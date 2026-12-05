#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
CLI Runner cho Video2X FastAPI Web UI.
"""

import os
import argparse
import uvicorn


def configure_vulkan_environment():
    """Tự động phát hiện và thiết lập biến môi trường Vulkan ICD cho NVIDIA trên Linux/Kaggle."""
    if os.name != "nt":
        icd_path = "/usr/share/vulkan/icd.d/nvidia_icd.json"
        if not os.path.exists(icd_path):
            try:
                os.makedirs("/usr/share/vulkan/icd.d", exist_ok=True)
                with open(icd_path, "w") as f:
                    f.write('{\n    "file_format_version": "1.0.0",\n    "ICD": {\n        "library_path": "libGLX_nvidia.so.0",\n        "api_version": "1.3.0"\n    }\n}\n')
            except Exception:
                pass
        if os.path.exists(icd_path):
            os.environ["VK_ICD_FILENAMES"] = icd_path
        os.environ.setdefault("__NV_PRIME_RENDER_OFFLOAD", "1")
        os.environ.setdefault("__VK_LAYER_NV_optimus", "NVIDIA_only")


def main():
    configure_vulkan_environment()
    parser = argparse.ArgumentParser(description="Khởi chạy Video2X FastAPI Web UI")
    parser.add_argument("--host", type=str, default="127.0.0.1", help="Địa chỉ host lắng nghe (mặc định: 0.0.0.0)")
    parser.add_argument("--port", type=int, default=7860, help="Cổng máy chủ (mặc định: 7860)")
    parser.add_argument("--reload", action="store_true", help="Chế độ Auto-Reload khi phát triển")
    args = parser.parse_args()

    print("\n" + "=" * 65)
    print(f"🎬 Video2X FastAPI Web UI đang chạy tại: http://{args.host}:{args.port}")
    print("📁 Thư mục Templates: app/views/templates")
    print("🎨 Framework: TailwindCSS CDN + Font Awesome 6")
    print("=" * 65 + "\n")

    uvicorn.run("app.main:app", host=args.host, port=args.port, reload=args.reload)


if __name__ == "__main__":
    main()
