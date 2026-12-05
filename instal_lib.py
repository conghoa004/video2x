
#!/usr/bin/env python3

import os
import re
import sys
import json
import shutil
import subprocess

from pathlib import Path


# ============================================================
# Configuration
# ============================================================

VIDEO2X_VERSION = "6.2.0"

VIDEO2X_URL = (
    "https://github.com/k4yt3x/video2x/releases/download/"
    f"{VIDEO2X_VERSION}/video2x-linux-ubuntu2204-amd64.deb"
)

DEB_FILE = Path("/tmp/video2x-linux-ubuntu2204-amd64.deb")

ICD_DIRS = [
    Path("/etc/vulkan/icd.d"),
    Path("/usr/share/vulkan/icd.d"),
]

ENV = os.environ.copy()


# ============================================================
# Helpers
# ============================================================

def run(command, check=True):
    print(f"[RUN] {' '.join(map(str, command))}")

    return subprocess.run(
        list(map(str, command)),
        check=check,
        env=ENV
    )


def command_exists(name):
    return shutil.which(name) is not None


def require_root():
    if os.geteuid() != 0:
        sys.exit("[ERROR] Please run with sudo.")


def detect_nvidia_driver():
    if not command_exists("nvidia-smi"):
        return None

    result = subprocess.run(
        ["nvidia-smi"],
        capture_output=True,
        text=True
    )

    if result.returncode != 0:
        return None

    match = re.search(
        r"Driver Version:\s*(\d+)",
        result.stdout
    )

    return match.group(1) if match else None


def download_file(url, destination):
    run([
        "wget",
        "-q",
        "--show-progress",
        "-O",
        str(destination),
        url
    ])


# ============================================================
# Step 1: Install FFmpeg and Vulkan
# ============================================================

def install_dependencies():
    print("\n[1/5] Installing FFmpeg and Vulkan dependencies...")

    run(["apt-get", "update", "-yqq"])

    run([
        "apt-get",
        "install",
        "-yqq",
        "software-properties-common"
    ])

    run([
        "add-apt-repository",
        "-y",
        "ppa:ubuntuhandbook1/ffmpeg7"
    ])

    run(["apt-get", "update", "-yqq"])

    run([
        "apt-get",
        "install",
        "-yqq",
        "--no-install-recommends",
        "libvulkan1",
        "libvulkan-dev",
        "vulkan-tools",
        "ffmpeg",
        "mesa-vulkan-drivers",
        "wget"
    ])


# ============================================================
# Step 2: Detect NVIDIA Driver
# ============================================================

def install_nvidia_libraries():
    print("\n[2/5] Detecting NVIDIA driver...")

    driver_version = detect_nvidia_driver()

    if not driver_version:
        print("[WARNING] NVIDIA driver not detected.")
        print("[INFO] Skipping NVIDIA library installation.")
        return

    print(f"[INFO] NVIDIA Driver: {driver_version}")

    package = f"libnvidia-gl-{driver_version}"

    result = subprocess.run(
        [
            "apt-get",
            "install",
            "-yqq",
            "--no-install-recommends",
            package
        ],
        env=ENV
    )

    if result.returncode != 0:
        print(f"[WARNING] Unable to install {package}.")
        print("[WARNING] Keeping existing NVIDIA libraries.")


# ============================================================
# Step 3: Install Video2X
# ============================================================

def install_video2x():
    print("\n[3/5] Installing Video2X...")

    download_file(VIDEO2X_URL, DEB_FILE)

    result = subprocess.run(
        [
            "apt-get",
            "install",
            "-yqq",
            str(DEB_FILE)
        ],
        env=ENV
    )

    if result.returncode != 0:
        run(["dpkg", "-i", str(DEB_FILE)])
        run(["apt-get", "install", "-fyqq"])


# ============================================================
# Step 4: Configure Vulkan NVIDIA ICD
# ============================================================

def configure_vulkan():
    print("\n[4/5] Configuring Vulkan ICD...")

    existing_icd = []

    for directory in ICD_DIRS:
        if directory.exists():
            existing_icd.extend(
                directory.glob("*nvidia*.json")
            )

    if existing_icd:
        icd_path = existing_icd[0]
        print(f"[INFO] Existing NVIDIA ICD: {icd_path}")

    else:
        library_candidates = [
            "libEGL_nvidia.so.0",
            "libGLX_nvidia.so.0"
        ]

        library = None

        for candidate in library_candidates:
            result = subprocess.run(
                ["ldconfig", "-p"],
                capture_output=True,
                text=True
            )

            if candidate in result.stdout:
                library = candidate
                break

        if not library:
            print("[WARNING] NVIDIA Vulkan library not found.")
            return

        icd_dir = Path("/usr/share/vulkan/icd.d")
        icd_dir.mkdir(parents=True, exist_ok=True)

        icd_path = icd_dir / "nvidia_icd.json"

        with icd_path.open("w") as file:
            json.dump({
                "file_format_version": "1.0.0",
                "ICD": {
                    "library_path": library,
                    "api_version": "1.3.0"
                }
            }, file, indent=4)

        print(f"[INFO] Created NVIDIA ICD: {icd_path}")

    ENV["VK_ICD_FILENAMES"] = str(icd_path)

    ENV["__NV_PRIME_RENDER_OFFLOAD"] = "1"
    ENV["__VK_LAYER_NV_optimus"] = "NVIDIA_only"

    run(["ldconfig"])


# ============================================================
# Step 5: Verify Installation
# ============================================================

def verify_installation():
    print("\n[5/5] Verifying installation...")

    if command_exists("nvidia-smi"):
        run(["nvidia-smi"], check=False)

    if command_exists("vulkaninfo"):
        run(
            ["vulkaninfo", "--summary"],
            check=False
        )
    else:
        print("[WARNING] vulkaninfo not found.")

    if command_exists("video2x"):
        run(["video2x", "--version"], check=False)
    else:
        print("[ERROR] Video2X executable not found.")
        return False

    return True


# ============================================================
# Main
# ============================================================

def main():
    require_root()

    try:
        install_dependencies()
        install_nvidia_libraries()
        install_video2x()
        configure_vulkan()

        if verify_installation():
            print("\n[SUCCESS] Video2X installation completed.")
        else:
            sys.exit("[ERROR] Video2X verification failed.")

    except subprocess.CalledProcessError as error:
        sys.exit(
            f"\n[ERROR] Command failed with exit code "
            f"{error.returncode}"
        )

    except Exception as error:
        sys.exit(f"\n[ERROR] {error}")


if __name__ == "__main__":
    main()
