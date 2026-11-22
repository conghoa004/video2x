import os
import re
import time
import shlex
import asyncio
import pathlib
import subprocess
from typing import AsyncGenerator, Optional, List
from collections import deque

from app.models.video import ProcessingOptions, TaskProgress, TaskResult
from app.services.ffmpeg_service import FFmpegService

PROJECT_ROOT = pathlib.Path(__file__).resolve().parent.parent.parent


class Video2XService:
    """Service quản lý tiến trình thực thi Video2X và stream log/tiến độ thời gian thực."""

    def __init__(self, output_dir: Optional[pathlib.Path] = None):
        if output_dir:
            self.output_dir = output_dir
        elif os.path.exists("/kaggle/working"):
            self.output_dir = pathlib.Path("/kaggle/working/output")
        else:
            self.output_dir = PROJECT_ROOT / "workspace" / "output"
            
        self.output_dir.mkdir(parents=True, exist_ok=True)

        self.current_process: Optional[subprocess.Popen] = None
        self.is_aborted: bool = False
        self.is_running: bool = False
        
        self.log_history: deque = deque(maxlen=500)
        self.latest_progress: TaskProgress = TaskProgress()
        self.latest_result: Optional[TaskResult] = None

    def abort(self) -> bool:
        """Hủy tiến trình đang chạy."""
        self.is_aborted = True
        if self.current_process and self.current_process.poll() is None:
            try:
                self.current_process.terminate()
                time.sleep(1)
                if self.current_process.poll() is None:
                    self.current_process.kill()
                self.is_running = False
                self.log_history.append("[ABORT] Tiến trình đã bị hủy bởi người dùng.")
                return True
            except Exception as e:
                self.log_history.append(f"[ABORT ERROR] Không thể hủy tiến trình: {e}")
                return False
        return False

    def build_command(self, opt: ProcessingOptions, output_file: pathlib.Path) -> List[str]:
        """Tạo danh sách đối số dòng lệnh cho video2x."""
        cmd = [
            "video2x",
            "--input", str(opt.input_file),
            "--output", str(output_file),
            "--codec", opt.codec,
            "--log-level", "info",
            "-e", f"preset={opt.preset}",
            "-e", f"crf={opt.crf}"
        ]

        if opt.bitrate > 0:
            cmd.extend(["--bit-rate", str(opt.bitrate)])

        if opt.pixfmt != "auto":
            cmd.extend(["--pix-fmt", opt.pixfmt])

        if opt.task_mode == "realesrgan":
            scale = opt.scale_factor
            if opt.realesrgan_model in ("realesrgan-plus", "realesrgan-plus-anime") and scale != 4:
                scale = 4

            cmd.extend([
                "--processor", "realesrgan",
                "--realesrgan-model", opt.realesrgan_model,
                "--scaling-factor", str(scale)
            ])
        elif opt.task_mode == "libplacebo":
            cmd.extend([
                "--processor", "libplacebo",
                "--libplacebo-shader", opt.shader_name
            ])
            if opt.target_width > 0:
                cmd.extend(["--width", str(opt.target_width)])
            if opt.target_height > 0:
                cmd.extend(["--height", str(opt.target_height)])

        return cmd

    async def run_task(self, opt: ProcessingOptions) -> AsyncGenerator[dict, None]:
        """
        Khởi chạy tiến trình video2x và yield các sự kiện theo thời gian thực (SSE format).
        Yields dict: {"event": "progress"|"log"|"complete"|"error", "data": {...}}
        """
        self.is_aborted = False
        self.is_running = True
        self.latest_progress = TaskProgress(
            is_running=True,
            current_frame=0,
            total_frames=0,
            percent=0.0,
            fps=0.0,
            elapsed="00:00:00",
            remaining="Đang ước tính...",
            status_text="Đang nạp video và khởi động Video2X...",
        )
        self.latest_result = None
        self.log_history.clear()
        
        # Báo cáo tiến độ ngay lập tức khi vừa nhấn bắt đầu
        yield {"event": "progress", "data": self.latest_progress.model_dump()}

        input_path = pathlib.Path(opt.input_file)
        if not input_path.exists():
            self.is_running = False
            err_msg = f"File đầu vào không tồn tại: {opt.input_file}"
            yield {"event": "error", "data": {"message": err_msg}}
            return

        input_meta = FFmpegService.get_metadata(str(input_path))
        info_str = f"{input_meta.resolution}, {input_meta.fps}" if input_meta.exists else "Sẵn sàng"
        self.latest_progress.status_text = f"Đã nạp video ({info_str}). Đang khởi tạo mô hình AI..."
        yield {"event": "progress", "data": self.latest_progress.model_dump()}

        timestamp = int(time.time())
        suffix = input_path.suffix if input_path.suffix else ".mp4"
        out_filename = f"{input_path.stem}_v2x_{timestamp}{suffix}"
        output_file = self.output_dir / out_filename

        cmd = self.build_command(opt, output_file)
        cmd_str = " ".join(shlex.quote(c) for c in cmd)
        start_log = f"Khởi chạy: {cmd_str}\n" + "-" * 60
        self.log_history.append(start_log)

        start_time = time.time()
        try:
            self.current_process = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.STDOUT,
                text=True,
                bufsize=1,
                universal_newlines=True
            )
            self.latest_progress.status_text = "Đang kết nối GPU Vulkan & biên dịch đồ họa AI..."
            yield {"event": "progress", "data": self.latest_progress.model_dump()}
        except Exception as e:
            self.is_running = False
            yield {"event": "error", "data": {"message": f"Không thể khởi động lệnh video2x: {e}"}}
            return

        # Pattern parse tiến trình: frame=158/158 (100.00%); fps=0.30; elapsed=00:08:55; remaining=00:00:00
        prog_regex = re.compile(
            r"frame=(\d+)/(\d+)\s*\(([\d\.]+)%\);\s*fps=([\d\.]+);\s*elapsed=([\d:]+);\s*remaining=([\d:]+)"
        )

        loop = asyncio.get_event_loop()
        while True:
            line = await loop.run_in_executor(None, self.current_process.stdout.readline)
            if not line and self.current_process.poll() is not None:
                break

            clean_line = line.strip()
            if not clean_line:
                continue

            self.log_history.append(clean_line)

            m = prog_regex.search(clean_line)
            if m:
                cur_f = int(m.group(1))
                tot_f = int(m.group(2))
                pct = float(m.group(3))
                fps = float(m.group(4))
                elapsed = m.group(5)
                remain = m.group(6)

                self.latest_progress = TaskProgress(
                    is_running=True,
                    current_frame=cur_f,
                    total_frames=tot_f,
                    percent=pct,
                    fps=fps,
                    elapsed=elapsed,
                    remaining=remain,
                    status_text=f"Đang render khung hình {cur_f}/{tot_f} ({pct:.1f}%)",
                    latest_log=clean_line
                )
                yield {"event": "progress", "data": self.latest_progress.model_dump()}
            else:
                # Cập nhật trạng thái trực quan trong giai đoạn khởi tạo (Vulkan, FFmpeg, model load)
                lower_line = clean_line.lower()
                updated_status = None
                if "vulkan device" in lower_line:
                    dev_name = clean_line.split(":")[-1].strip() if ":" in clean_line else "GPU"
                    updated_status = f"Đã kết nối {dev_name}. Đang nạp AI Shaders..."
                elif "libx264" in lower_line or "nvenc" in lower_line or "libx265" in lower_line:
                    updated_status = "Đang cấu hình bộ mã hóa FFmpeg..."
                elif "queue" in lower_line or "fp16" in lower_line or "subgroup" in lower_line:
                    updated_status = "Đang tối ưu nhân tính toán AI trên GPU..."
                elif "processing file" in lower_line:
                    updated_status = "Đang giải mã và phân tích khung hình..."

                if updated_status:
                    self.latest_progress.status_text = updated_status
                    yield {"event": "progress", "data": self.latest_progress.model_dump()}

        returncode = self.current_process.poll()
        self.is_running = False
        duration = round(time.time() - start_time, 1)

        if self.is_aborted:
            yield {"event": "error", "data": {"message": "Tiến trình đã bị người dùng hủy bỏ."}}
            return

        # Kiểm tra file video thành phẩm
        if output_file.exists() and output_file.stat().st_size > 1024:
            out_meta = FFmpegService.get_metadata(str(output_file))
            res = TaskResult(
                success=True,
                exit_code=returncode,
                output_filepath=str(output_file.resolve()),
                output_filename=output_file.name,
                duration_seconds=duration,
                input_meta=input_meta,
                output_meta=out_meta,
                message=f"Xử lý thành công trong {duration}s! Dung lượng: {out_meta.size_mb} MB"
            )
            self.latest_result = res
            self.latest_progress.is_running = False
            self.latest_progress.percent = 100.0
            self.latest_progress.status_text = "Hoàn thành xuất sắc!"
            yield {"event": "progress", "data": self.latest_progress.model_dump()}
            yield {"event": "complete", "data": res.model_dump()}
        else:
            err_msg = f"Tiến trình kết thúc không tạo ra file video (Exit code: {returncode})"
            yield {"event": "error", "data": {"message": err_msg}}


video2x_service = Video2XService()
