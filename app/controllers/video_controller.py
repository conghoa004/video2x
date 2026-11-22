import os
import mimetypes
import aiofiles
import pathlib
from typing import Optional
from fastapi import APIRouter, UploadFile, File, HTTPException, Query
from fastapi.responses import FileResponse
from pydantic import BaseModel

from app.models.video import VideoMetadata
from app.services.ffmpeg_service import FFmpegService

router = APIRouter(prefix="/api/video", tags=["Video"])

# Đường dẫn thư mục gốc của dự án
PROJECT_ROOT = pathlib.Path(__file__).resolve().parent.parent.parent

if os.path.exists("/kaggle/working"):
    INPUT_DIR = pathlib.Path("/kaggle/working/input")
    OUTPUT_DIR = pathlib.Path("/kaggle/working/output")
else:
    INPUT_DIR = PROJECT_ROOT / "workspace" / "input"
    OUTPUT_DIR = PROJECT_ROOT / "workspace" / "output"

INPUT_DIR.mkdir(parents=True, exist_ok=True)
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)


class ProbeRequest(BaseModel):
    filepath: str


@router.post("/upload")
async def upload_video(file: UploadFile = File(...)):
    """Tiếp nhận tải lên file video từ máy người dùng và lưu vào thư mục input."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Tên file không hợp lệ.")

    INPUT_DIR.mkdir(parents=True, exist_ok=True)
    dest_path = INPUT_DIR / file.filename

    try:
        async with aiofiles.open(dest_path, "wb") as out_file:
            while content := await file.read(1024 * 1024):  # 1MB chunk buffer
                await out_file.write(content)
    except Exception as e:
        raise HTTPException(status_code=500, detail=f"Lỗi khi lưu file: {str(e)}")

    meta = FFmpegService.get_metadata(str(dest_path))
    meta_dict = meta.model_dump()
    return {
        "status": "success",
        "metadata": meta_dict,
        **meta_dict
    }


@router.post("/probe", response_model=VideoMetadata)
async def probe_video_path(req: ProbeRequest):
    """Trích xuất metadata của file video có sẵn trên đường dẫn server (như Kaggle Dataset)."""
    clean_path = req.filepath.strip()
    path = pathlib.Path(clean_path)
    if not path.exists():
        raise HTTPException(status_code=404, detail=f"Không tìm thấy file: {clean_path}")

    meta = FFmpegService.get_metadata(str(path))
    return meta


@router.get("/stream/{filename}")
async def stream_video(
    filename: str, 
    type: str = Query(default="output", pattern="^(input|output)$"),
    path: Optional[str] = Query(default=None, description="Đường dẫn tuyệt đối tùy chọn đến file video")
):
    """Phát video trực tiếp với hỗ trợ xem trước trên trình duyệt."""
    if path and pathlib.Path(path).is_file():
        target_path = pathlib.Path(path)
    else:
        target_dir = OUTPUT_DIR if type == "output" else INPUT_DIR
        target_path = target_dir / filename

    if not target_path.exists() or not target_path.is_file():
        raise HTTPException(status_code=404, detail="Video không tồn tại.")

    mime_type, _ = mimetypes.guess_type(str(target_path))
    return FileResponse(
        path=str(target_path),
        media_type=mime_type or "video/mp4",
        filename=target_path.name
    )


@router.get("/download/{filename}")
async def download_video(
    filename: str, 
    type: str = Query(default="output", pattern="^(input|output)$"),
    path: Optional[str] = Query(default=None)
):
    """Tải file video về máy tính cá nhân dưới dạng attachment."""
    if path and pathlib.Path(path).is_file():
        target_path = pathlib.Path(path)
    else:
        target_dir = OUTPUT_DIR if type == "output" else INPUT_DIR
        target_path = target_dir / filename

    if not target_path.exists():
        raise HTTPException(status_code=404, detail="File không tồn tại.")

    return FileResponse(
        path=str(target_path),
        filename=target_path.name,
        media_type="application/octet-stream"
    )
