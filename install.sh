#!/usr/bin/env bash
set -Eeuo pipefail

# ==================================================
# Configuration
# ==================================================

VIDEO2X_VERSION="6.2.0"
VIDEO2X_REPOSITORY="https://github.com/conghoa004/video2x.git"

PROJECT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TMP_DIR="$(mktemp -d)"

ENABLE_FFMPEG7_PPA="${ENABLE_FFMPEG7_PPA:-0}"
START_SERVER="${START_SERVER:-1}"

export DEBIAN_FRONTEND=noninteractive

# ==================================================
# Logging
# ==================================================

log() {
    echo
    echo "[$(date '+%H:%M:%S')] $*"
}

warn() {
    echo "[WARNING] $*" >&2
}

fail() {
    echo "[ERROR] $*" >&2
    exit 1
}

cleanup() {
    rm -rf "${TMP_DIR}"
}

trap cleanup EXIT
trap 'fail "Installation failed at line ${LINENO}."' ERR

# ==================================================
# Preflight checks
# ==================================================

if [[ "${EUID}" -ne 0 ]]; then
    fail "Please run this script as root."
fi

if ! command -v apt-get >/dev/null 2>&1; then
    fail "APT package manager is required."
fi

if ! command -v python3 >/dev/null 2>&1; then
    fail "Python 3 is not installed."
fi

if ! command -v git >/dev/null 2>&1; then
    apt-get update -yqq
    apt-get install -yqq git
fi

if [[ ! -f "${PROJECT_DIR}/run.py" ]]; then
    log "Cloning Video2X Web UI repository..."

    git clone --depth 1 \
        "${VIDEO2X_REPOSITORY}" \
        "${TMP_DIR}/repo"

    cp -a "${TMP_DIR}/repo/." "${PROJECT_DIR}/"

    if [[ ! -f "${PROJECT_DIR}/run.py" ]]; then
        fail "run.py was not found in the repository."
    fi
fi

cd "${PROJECT_DIR}"

# ==================================================
# Detect Ubuntu version
# ==================================================

source /etc/os-release

log "Detected operating system: ${PRETTY_NAME}"

case "${VERSION_ID}" in
    "22.04")
        UBUNTU_BUILD="ubuntu2204"
        ;;
    "24.04")
        UBUNTU_BUILD="ubuntu2404"
        ;;
    *)
        fail "Unsupported Ubuntu version: ${VERSION_ID}"
        ;;
esac

log "Selected Video2X build: ${UBUNTU_BUILD}"

# ==================================================
# 1. Install system dependencies
# ==================================================

log "[1/5] Installing system dependencies..."

apt-get update -yqq

apt-get install -yqq --no-install-recommends \
    ca-certificates \
    wget \
    curl \
    software-properties-common \
    libvulkan1 \
    libvulkan-dev \
    vulkan-tools \
    ffmpeg \
    mesa-vulkan-drivers

# Optional FFmpeg 7 PPA for Ubuntu 22.04.
if [[ "${ENABLE_FFMPEG7_PPA}" == "1" ]]; then

    if [[ "${VERSION_ID}" != "22.04" ]]; then
        warn "FFmpeg 7 PPA option is intended for Ubuntu 22.04."
    else
        log "Installing FFmpeg 7 PPA..."

        add-apt-repository -y \
            ppa:ubuntuhandbook1/ffmpeg7

        apt-get update -yqq

        apt-get install -yqq --no-install-recommends ffmpeg
    fi
fi

# ==================================================
# 2. Detect NVIDIA driver
# ==================================================

log "[2/5] Detecting NVIDIA GPU and driver..."

NVIDIA_DRIVER_VERSION=""

if command -v nvidia-smi >/dev/null 2>&1; then

    NVIDIA_DRIVER_VERSION="$(
        nvidia-smi --query-gpu=driver_version \
            --format=csv,noheader 2>/dev/null |
        head -n 1
    )"

    log "NVIDIA driver: ${NVIDIA_DRIVER_VERSION}"

    nvidia-smi

else
    warn "NVIDIA GPU was not detected."
fi

# Check NVIDIA Vulkan library.
if ldconfig -p | grep -q 'libGLX_nvidia.so.0'; then
    log "NVIDIA Vulkan user-space library detected."
else
    warn "libGLX_nvidia.so.0 is not available."
    warn "NVIDIA Vulkan may not work until the driver libraries are available."
fi

# ==================================================
# 3. Download and install Video2X
# ==================================================

log "[3/5] Installing Video2X ${VIDEO2X_VERSION}..."

VIDEO2X_DEB_FILE="${TMP_DIR}/video2x.deb"

VIDEO2X_DEB_URL="https://github.com/k4yt3x/video2x/releases/download/${VIDEO2X_VERSION}/video2x-linux-${UBUNTU_BUILD}-amd64.deb"

wget --show-progress \
    -O "${VIDEO2X_DEB_FILE}" \
    "${VIDEO2X_DEB_URL}"

if [[ ! -s "${VIDEO2X_DEB_FILE}" ]]; then
    fail "Video2X package download failed."
fi

# Remove previous installation if present.
if dpkg-query -W -f='${Status}' video2x 2>/dev/null |
    grep -q "install ok installed"; then

    log "Removing previous Video2X installation..."

    apt-get remove -y video2x
fi

# Install the matching Ubuntu package.
apt-get install -y "${VIDEO2X_DEB_FILE}"

ldconfig

# ==================================================
# 4. Configure Vulkan
# ==================================================

log "[4/5] Configuring Vulkan..."

ICD_DIR="/usr/share/vulkan/icd.d"
ICD_FILE="${ICD_DIR}/nvidia_icd.json"

mkdir -p "${ICD_DIR}"

# Create NVIDIA ICD only when no NVIDIA ICD exists.
if ! find "${ICD_DIR}" -maxdepth 1 \
    -iname '*nvidia*.json' -print -quit | grep -q .; then

    if ldconfig -p | grep -q 'libGLX_nvidia.so.0'; then

        cat > "${ICD_FILE}" <<'EOF'
{
    "file_format_version": "1.0.0",
    "ICD": {
        "library_path": "libGLX_nvidia.so.0",
        "api_version": "1.3.0"
    }
}
EOF

        log "Created NVIDIA Vulkan ICD."
    else
        warn "Skipping NVIDIA ICD creation."
    fi
fi

# Set NVIDIA environment variables.
export __NV_PRIME_RENDER_OFFLOAD=1
export __VK_LAYER_NV_optimus=NVIDIA_only

# Use an NVIDIA ICD only if the library and configuration exist.
if [[ -f "${ICD_FILE}" ]] &&
    ldconfig -p | grep -q 'libGLX_nvidia.so.0'; then

    export VK_ICD_FILENAMES="${ICD_FILE}"
fi

ldconfig

# ==================================================
# 5. Verify installation
# ==================================================

log "[5/5] Verifying installation..."

echo
echo "========== System =========="

echo "OS: ${PRETTY_NAME}"
echo "Architecture: $(uname -m)"

echo
echo "========== FFmpeg =========="

ffmpeg -version | head -n 1
ffprobe -version | head -n 1

echo
echo "========== Video2X =========="

VIDEO2X_BIN="$(command -v video2x || true)"

if [[ -z "${VIDEO2X_BIN}" ]]; then
    fail "Video2X executable was not found in PATH."
fi

echo "Executable: ${VIDEO2X_BIN}"

# Check all shared library dependencies.
LDD_OUTPUT="$(ldd "${VIDEO2X_BIN}" 2>&1 || true)"

if grep -q 'not found' <<< "${LDD_OUTPUT}"; then
    echo "${LDD_OUTPUT}"
    fail "Video2X has missing shared libraries."
fi

video2x --version

echo
echo "========== Vulkan =========="

if command -v vulkaninfo >/dev/null 2>&1; then

    if ! vulkaninfo --summary 2>/dev/null |
        grep -E 'deviceName|driverName'; then

        warn "Vulkan device information is unavailable."
    fi

else
    warn "vulkaninfo is unavailable."
fi

echo
echo "========== NVIDIA =========="

if command -v nvidia-smi >/dev/null 2>&1; then
    nvidia-smi
else
    warn "NVIDIA GPU is unavailable."
fi

# ==================================================
# Final
# ==================================================

echo
echo "=========================================="
echo "Video2X installation completed."
echo "Video2X version: ${VIDEO2X_VERSION}"
echo "Ubuntu build: ${UBUNTU_BUILD}"
echo "=========================================="

# ==================================================
# Start FastAPI Web UI
# ==================================================

if [[ "${START_SERVER}" == "1" ]]; then

    if [[ ! -f "${PROJECT_DIR}/run.py" ]]; then
        fail "FastAPI entry point run.py was not found."
    fi

    log "Starting Video2X FastAPI Web UI..."

    exec python3 run.py

else
    log "Installation completed. Server startup skipped."
fi