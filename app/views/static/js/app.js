/**
 * Video2X Web UI Studio Controller (Vanilla JavaScript)
 * Quản lý tương tác DOM, Tải lên video,
 * SSE Live Progress, Video Stream và Phím tắt.
 */

let selectedFilePath = "";
let selectedFileName = "";
let outputFileName = "";
let currentTaskMode = "realesrgan";
let currentScale = 4;
let sseEventSource = null;
let currentPlayerTab = "output";
let taskTimerInterval = null;
let taskStartTime = null;

// ==========================================
// 1. KHỞI TẠO VÀ LOAD TRẠNG THÁI HỆ THỐNG
// ==========================================
document.addEventListener("DOMContentLoaded", () => {
    fetchSystemEnvironment();
    fetchGpuStatus();
    connectSSE();
    setupDropzone();
    setupKeyboardShortcuts();
    setupModelWatchers();
});

function setupModelWatchers() {
    const modelSelect = document.getElementById("realesrgan-model");
    if (modelSelect) {
        modelSelect.addEventListener("change", (e) => {
            if (e.target.value !== "realesr-animevideov3") {
                setScale(4);
                document.querySelectorAll(".scale-btn").forEach((b) => {
                    if (b.dataset.scale !== "4") {
                        b.disabled = true;
                        b.classList.add("opacity-40", "cursor-not-allowed");
                    }
                });
            } else {
                document.querySelectorAll(".scale-btn").forEach((b) => {
                    b.disabled = false;
                    b.classList.remove("opacity-40", "cursor-not-allowed");
                });
            }
        });
    }
}

async function fetchSystemEnvironment() {
    try {
        const res = await fetch("/api/system/env");
        if (res.ok) {
            const data = await res.json();
            const vulkanText = document.getElementById("vulkan-text");
            const diskText = document.getElementById("disk-text");

            if (vulkanText) {
                if (data.vulkan) {
                    vulkanText.innerText = data.vulkan_device || "Vulkan Ready";
                    vulkanText.classList.remove("text-slate-300", "text-rose-400", "text-amber-400");
                    vulkanText.classList.add("text-emerald-400");
                } else {
                    vulkanText.innerText = data.vulkan_device ? `Vulkan: ${data.vulkan_device}` : "Vulkan Chưa sẵn sàng";
                    vulkanText.classList.remove("text-slate-300", "text-emerald-400");
                    vulkanText.classList.add("text-amber-400");
                }
            }

            if (diskText && data.disk_free_gb) {
                diskText.innerText = `Disk: ${data.disk_free_gb} GB trống`;
            }
        }
    } catch (e) {
        console.error("Lỗi lấy thông tin env:", e);
    }
}

async function fetchGpuStatus() {
    try {
        const res = await fetch("/api/system/gpu");
        if (res.ok) {
            const data = await res.json();
            const gpuText = document.getElementById("gpu-text");
            if (gpuText) {
                gpuText.innerText = data.available ? `${data.name} (${data.driver_ver})` : "Không tìm thấy GPU";
            }
            
            // Tính phần trăm VRAM
            let vramPct = 0;
            const usedMatch = (data.vram_used || "").match(/(\d+)/);
            const totalMatch = (data.vram_total || "").match(/(\d+)/);
            if (usedMatch && totalMatch) {
                const used = parseFloat(usedMatch[1]);
                const total = parseFloat(totalMatch[1]);
                if (total > 0) {
                    vramPct = Math.round((used / total) * 100);
                }
            }

            // Cập nhật các trường modal
            const mName = document.getElementById("modal-gpu-name");
            const mDriver = document.getElementById("modal-gpu-driver");
            const mVram = document.getElementById("modal-gpu-vram");
            const mTemp = document.getElementById("modal-gpu-temp");
            const mUtil = document.getElementById("modal-gpu-util");
            const mPower = document.getElementById("modal-gpu-power");
            const mVramBar = document.getElementById("modal-gpu-vram-bar");
            const mVramPct = document.getElementById("modal-gpu-vram-pct");
            const mStatus = document.getElementById("modal-gpu-status-text");

            if (mName) mName.innerText = data.name;
            if (mDriver) mDriver.innerText = data.driver_ver;
            if (mVram) mVram.innerText = `${data.vram_used} / ${data.vram_total}`;
            if (mTemp) mTemp.innerText = data.temperature;
            if (mUtil) mUtil.innerText = data.gpu_util || "0%";
            if (mPower) mPower.innerText = data.power || "N/A";
            if (mVramBar) mVramBar.style.width = vramPct + "%";
            if (mVramPct) mVramPct.innerText = vramPct + "%";
            if (mStatus) mStatus.innerText = data.available ? "Đang hoạt động" : "Không tìm thấy GPU";
        }
    } catch (e) {
        console.error("Lỗi lấy thông tin GPU:", e);
    }
}

// ==========================================
// 2. QUẢN LÝ CHỌN / TẢI VIDEO
// ==========================================
function switchInputMode(mode) {
    const uploadBtn = document.getElementById("tab-btn-upload");
    const pathBtn = document.getElementById("tab-btn-path");
    const uploadSec = document.getElementById("input-section-upload");
    const pathSec = document.getElementById("input-section-path");

    if (mode === "upload") {
        uploadBtn.className = "px-3 py-1 rounded-lg bg-accent-600 text-white font-semibold transition shadow-sm";
        pathBtn.className = "px-3 py-1 rounded-lg text-slate-400 hover:text-white transition";
        uploadSec.classList.remove("hidden");
        pathSec.classList.add("hidden");
    } else {
        pathBtn.className = "px-3 py-1 rounded-lg bg-accent-600 text-white font-semibold transition shadow-sm";
        uploadBtn.className = "px-3 py-1 rounded-lg text-slate-400 hover:text-white transition";
        pathSec.classList.remove("hidden");
        uploadSec.classList.add("hidden");
    }
}

function setupDropzone() {
    const dropzone = document.getElementById("dropzone");
    const fileInput = document.getElementById("video-file-input");

    if (!dropzone || !fileInput) return;

    fileInput.addEventListener("click", (e) => e.stopPropagation());

    dropzone.addEventListener("click", (e) => {
        if (e.target !== fileInput) {
            fileInput.click();
        }
    });

    dropzone.addEventListener("dragover", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.add("border-accent-500", "bg-accent-500/10");
    });

    dropzone.addEventListener("dragleave", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove("border-accent-500", "bg-accent-500/10");
    });

    dropzone.addEventListener("drop", (e) => {
        e.preventDefault();
        e.stopPropagation();
        dropzone.classList.remove("border-accent-500", "bg-accent-500/10");
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
            uploadFile(e.dataTransfer.files[0]);
        }
    });
}

function handleFileSelect(e) {
    if (e.target.files && e.target.files.length > 0) {
        const file = e.target.files[0];
        uploadFile(file);
    }
    e.target.value = "";
}

function uploadFile(file) {
    if (!file) return;

    const progressContainer = document.getElementById("upload-progress-container");
    const progressBar = document.getElementById("upload-progress-bar");
    const filenameLabel = document.getElementById("upload-filename");
    const percentLabel = document.getElementById("upload-percent");

    filenameLabel.innerText = file.name;
    progressContainer.classList.remove("hidden");
    progressBar.style.width = "0%";
    percentLabel.innerText = "0%";

    const formData = new FormData();
    formData.append("file", file);

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/video/upload", true);

    xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) {
            const pct = Math.round((e.loaded / e.total) * 100);
            progressBar.style.width = pct + "%";
            percentLabel.innerText = pct + "%";
        }
    };

    xhr.onload = () => {
        progressContainer.classList.add("hidden");
        if (xhr.status === 200) {
            try {
                const res = JSON.parse(xhr.responseText);
                const meta = res.metadata || res;
                displayVideoMetadata(meta);
            } catch (err) {
                alert("Lỗi đọc dữ liệu video từ phản hồi máy chủ: " + err.message);
            }
        } else if (xhr.status === 401) {
            alert("Phiên đăng nhập đã hết hạn. Vui lòng đăng nhập lại!");
            window.location.href = "/login";
        } else {
            let msg = xhr.responseText;
            try {
                const errObj = JSON.parse(xhr.responseText);
                msg = errObj.detail || msg;
            } catch (_) {}
            alert("Lỗi tải video lên: " + msg);
        }
    };

    xhr.onerror = () => {
        progressContainer.classList.add("hidden");
        alert("Lỗi kết nối mạng khi tải video lên máy chủ!");
    };

    xhr.send(formData);
}

async function probeVideoPath() {
    const pathInput = document.getElementById("dataset-filepath-input");
    const path = pathInput.value.trim();
    if (!path) {
        alert("Vui lòng nhập đường dẫn video!");
        return;
    }

    try {
        const res = await fetch("/api/video/probe", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ filepath: path })
        });

        if (res.ok) {
            const meta = await res.json();
            displayVideoMetadata(meta);
        } else {
            const err = await res.json();
            alert("Không thể phân tích video: " + (err.detail || "File không tồn tại"));
        }
    } catch (e) {
        alert("Lỗi kiểm tra đường dẫn: " + e);
    }
}

function displayVideoMetadata(meta) {
    if (!meta) {
        console.error("displayVideoMetadata called with null or undefined meta");
        return;
    }
    selectedFilePath = meta.filepath || "";
    selectedFileName = meta.filename || "";

    const card = document.getElementById("video-meta-card");
    document.getElementById("meta-filename").innerText = meta.filename || "video.mp4";
    document.getElementById("meta-filepath").innerText = meta.filepath || "";
    document.getElementById("meta-res").innerText = meta.resolution || "Không xác định";
    document.getElementById("meta-fps").innerText = meta.fps || "N/A";
    document.getElementById("meta-dur").innerText = meta.duration || "N/A";
    document.getElementById("meta-size").innerText = (meta.size_mb || 0) + " MB";
    card.classList.remove("hidden");
}

function clearSelectedVideo() {
    selectedFilePath = "";
    selectedFileName = "";
    document.getElementById("video-meta-card").classList.add("hidden");
    document.getElementById("dataset-filepath-input").value = "";
    document.getElementById("video-file-input").value = "";
}

function previewSourceVideo() {
    if (!selectedFileName && !selectedFilePath) return;

    const player = document.getElementById("result-video-player");
    const placeholder = document.getElementById("video-placeholder");
    const streamUrl = `/api/video/stream/${encodeURIComponent(selectedFileName)}?type=input&path=${encodeURIComponent(selectedFilePath)}`;

    player.src = streamUrl;
    player.classList.remove("hidden");
    placeholder.classList.add("hidden");
    player.play().catch(() => {});
}

// ==========================================
// 3. ĐIỀU KHIỂN CHẾ ĐỘ & MÔ HÌNH AI
// ==========================================
function selectTaskMode(mode) {
    currentTaskMode = mode;
    const modes = ["realesrgan", "libplacebo"];

    modes.forEach((m) => {
        const btn = document.getElementById(`mode-btn-${m}`);
        const group = document.getElementById(`group-${m}`);
        if (!btn || !group) return;
        if (m === mode) {
            btn.className = "py-2.5 rounded-lg bg-accent-600 text-white transition text-center flex flex-col items-center shadow-sm";
            group.classList.remove("hidden");
        } else {
            btn.className = "py-2.5 rounded-lg text-slate-400 hover:text-white transition text-center flex flex-col items-center";
            group.classList.add("hidden");
        }
    });
}

function setScale(val) {
    currentScale = val;
    document.getElementById("scale-badge").innerText = val + "x";
    document.querySelectorAll(".scale-btn").forEach((b) => {
        if (parseInt(b.dataset.scale) === val) {
            b.className = "scale-btn py-2 rounded-xl border border-accent-500/80 bg-accent-600/20 text-xs font-bold text-accent-400 transition";
        } else {
            b.className = "scale-btn py-2 rounded-xl border border-slate-800 bg-slate-950 text-xs font-semibold text-slate-300 hover:border-slate-700 transition";
        }
    });
}

function updateCrfLabel(val) {
    const badge = document.getElementById("crf-value-badge");
    let label = "Đẹp chuẩn";
    if (val <= 16) label = "Gần Lossless";
    else if (val >= 24) label = "Nén sâu";
    badge.innerText = `${val} (${label})`;
}

function toggleAccordion(id) {
    const el = document.getElementById(id);
    const icon = document.getElementById("accordion-icon-" + id);
    if (el) {
        el.classList.toggle("hidden");
        if (icon) {
            icon.classList.toggle("rotate-180");
        }
    }
}

// ==========================================
// 4. SERVER-SENT EVENTS (SSE) & TIẾN TRÌNH
// ==========================================
function connectSSE() {
    if (sseEventSource) {
        sseEventSource.close();
    }

    sseEventSource = new EventSource("/api/tasks/stream");

    sseEventSource.addEventListener("progress", (e) => {
        const p = JSON.parse(e.data);
        updateProgressUI(p);
    });

    sseEventSource.addEventListener("complete", (e) => {
        const r = JSON.parse(e.data);
        onTaskComplete(r);
    });

    sseEventSource.addEventListener("error", (e) => {
        if (e.data) {
            try {
                const err = JSON.parse(e.data);
                setProcessingState(false);
                const banner = document.getElementById("status-banner");
                if (banner) {
                    banner.className = "mt-4 p-3.5 rounded-xl bg-red-950/40 border border-red-900/60 text-xs text-red-300 flex items-center space-x-2.5";
                    document.getElementById("status-banner-text").innerText = err.message || "Lỗi xử lý";
                }
            } catch (_) {}
        }
    });
}

function startElapsedTimer() {
    stopElapsedTimer();
    taskStartTime = Date.now();
    taskTimerInterval = setInterval(() => {
        const diffSec = Math.floor((Date.now() - taskStartTime) / 1000);
        const hrs = String(Math.floor(diffSec / 3600)).padStart(2, "0");
        const mins = String(Math.floor((diffSec % 3600) / 60)).padStart(2, "0");
        const secs = String(diffSec % 60).padStart(2, "0");
        const el = document.getElementById("stat-elapsed");
        if (el) el.innerText = `${hrs}:${mins}:${secs}`;
    }, 1000);
}

function stopElapsedTimer() {
    if (taskTimerInterval) {
        clearInterval(taskTimerInterval);
        taskTimerInterval = null;
    }
}

function updateProgressUI(p) {
    setProcessingState(true);

    const pBar = document.getElementById("main-progress-bar");
    if (pBar) {
        pBar.style.width = Math.max(p.percent, p.is_running ? 4 : 0) + "%";
    }

    document.getElementById("progress-percent-badge").innerText = p.percent.toFixed(1) + "%";

    if (p.current_frame > 0 || p.total_frames > 0) {
        document.getElementById("stat-frames").innerText = `${p.current_frame.toLocaleString()} / ${p.total_frames.toLocaleString()}`;
    }

    if (p.fps > 0) {
        document.getElementById("stat-fps").innerText = p.fps.toFixed(2) + " FPS";
    }

    if (p.elapsed && p.elapsed !== "00:00:00") {
        document.getElementById("stat-elapsed").innerText = p.elapsed;
    }

    if (p.remaining && p.remaining !== "00:00:00") {
        document.getElementById("stat-remaining").innerText = p.remaining;
    }

    const banner = document.getElementById("status-banner");
    if (banner) {
        banner.className = "mt-4 p-3.5 rounded-xl bg-accent-950/40 border border-accent-900/60 text-xs text-accent-300 flex items-center space-x-2.5";
        document.getElementById("status-banner-text").innerText = p.status_text;
    }

    // Header live pill
    const headerStatus = document.getElementById("header-status-text");
    if (headerStatus) {
        if (p.percent > 0) {
            headerStatus.innerText = `Đang xử lý ${p.percent.toFixed(0)}%`;
        } else {
            headerStatus.innerText = "Đang nạp AI...";
        }
    }
}

async function startProcessing() {
    if (!selectedFilePath) {
        alert("Vui lòng chọn hoặc tải lên một file video trước!");
        return;
    }

    const payload = {
        input_file: selectedFilePath,
        task_mode: currentTaskMode,
        realesrgan_model: document.getElementById("realesrgan-model") ? document.getElementById("realesrgan-model").value : "realesr-animevideov3",
        scale_factor: currentScale,
        shader_name: document.getElementById("anime4k-shader") ? document.getElementById("anime4k-shader").value : "anime4k-v4-a",
        target_width: parseInt(document.getElementById("target-width") ? document.getElementById("target-width").value : 0) || 0,
        target_height: parseInt(document.getElementById("target-height") ? document.getElementById("target-height").value : 0) || 0,
        codec: document.getElementById("encoder-codec") ? document.getElementById("encoder-codec").value : "libx264",
        preset: document.getElementById("encoder-preset") ? document.getElementById("encoder-preset").value : "slow",
        crf: parseInt(document.getElementById("encoder-crf") ? document.getElementById("encoder-crf").value : 18) || 18,
        pixfmt: document.getElementById("encoder-pixfmt") ? document.getElementById("encoder-pixfmt").value : "yuv420p",
        bitrate: parseInt(document.getElementById("encoder-bitrate") ? document.getElementById("encoder-bitrate").value : 0) || 0
    };

    try {
        setProcessingState(true);
        const res = await fetch("/api/tasks/start", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload)
        });

        if (!res.ok) {
            const err = await res.json();
            alert("Lỗi: " + (err.detail || "Không thể khởi động"));
            setProcessingState(false);
        }
    } catch (e) {
        alert("Lỗi kết nối khi gửi lệnh khởi chạy: " + e);
        setProcessingState(false);
    }
}

async function abortProcessing() {
    if (!confirm("Bạn có chắc chắn muốn hủy tiến trình đang chạy?")) return;
    try {
        await fetch("/api/tasks/abort", { method: "POST" });
    } catch (e) {
        console.error("Lỗi khi gửi lệnh hủy:", e);
    }
}

function setProcessingState(running) {
    const btnStart = document.getElementById("btn-start");
    const btnAbort = document.getElementById("btn-abort");
    const pill = document.getElementById("badge-status-pill");
    const pillText = document.getElementById("header-status-text");

    if (running) {
        startElapsedTimer();
        btnStart.disabled = true;
        btnStart.classList.add("opacity-50", "cursor-not-allowed");
        btnAbort.disabled = false;
        btnAbort.classList.remove("bg-slate-800", "text-slate-500", "cursor-not-allowed");
        btnAbort.classList.add("bg-rose-600", "text-white", "hover:bg-rose-500");

        // Cập nhật ngay các thẻ chỉ số để người dùng thấy rõ hệ thống đã lập tức tiếp nhận và đang chạy
        document.getElementById("progress-percent-badge").innerText = "0.0%";
        const pBar = document.getElementById("main-progress-bar");
        if (pBar) {
            pBar.style.width = "4%";
            pBar.classList.add("progress-glow");
        }
        document.getElementById("stat-frames").innerText = "Đang nạp video...";
        document.getElementById("stat-fps").innerText = "Đang khởi tạo...";
        document.getElementById("stat-remaining").innerText = "Đang ước tính...";

        const banner = document.getElementById("status-banner");
        if (banner) {
            banner.className = "mt-4 p-3.5 rounded-xl bg-accent-950/40 border border-accent-900/60 text-xs text-accent-300 flex items-center space-x-2.5";
            document.getElementById("status-banner-text").innerText = "Đang nạp mô hình AI & khởi động Video2X...";
        }

        if (pill) {
            pill.className = "hidden sm:flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-accent-950/40 border border-accent-800/60 text-accent-300";
            if (pillText) pillText.innerText = "Đang khởi động...";
        }
    } else {
        stopElapsedTimer();
        btnStart.disabled = false;
        btnStart.classList.remove("opacity-50", "cursor-not-allowed");
        btnAbort.disabled = true;
        btnAbort.className = "py-4 px-6 rounded-2xl bg-slate-800 text-slate-500 font-bold text-sm flex items-center justify-center space-x-2 transition cursor-not-allowed shrink-0";

        if (pill) {
            pill.className = "hidden sm:flex items-center space-x-1.5 px-3 py-1.5 rounded-xl bg-emerald-950/40 border border-emerald-800/60 text-emerald-300";
            if (pillText) pillText.innerText = "Sẵn sàng";
        }
    }
}

function onTaskComplete(res) {
    setProcessingState(false);

    if (!res.success) {
        const banner = document.getElementById("status-banner");
        if (banner) {
            banner.className = "mt-4 p-3.5 rounded-xl bg-red-950/40 border border-red-900/60 text-xs text-red-300 flex items-center space-x-2.5";
            document.getElementById("status-banner-text").innerText = `Thất bại: ${res.message}`;
        }
        return;
    }

    outputFileName = res.output_filename;

    const banner = document.getElementById("status-banner");
    if (banner) {
        banner.className = "mt-4 p-3.5 rounded-xl bg-emerald-950/40 border border-emerald-900/60 text-xs text-emerald-300 flex items-center space-x-2.5";
        document.getElementById("status-banner-text").innerText = `Xử lý hoàn tất trong ${res.duration_seconds}s!`;
    }

    // Tabs
    const tabGroup = document.getElementById("player-tab-group");
    if (tabGroup) tabGroup.classList.remove("hidden");

    // Video player
    switchPlayerTab("output");

    // Download button
    const downloadBtn = document.getElementById("btn-download-video");
    const downloadUrl = `/api/video/download/${encodeURIComponent(res.output_filename)}?type=output`;
    downloadBtn.href = downloadUrl;
    downloadBtn.classList.remove("hidden");
    downloadBtn.classList.add("flex");

    // Comparison Matrix
    const compCard = document.getElementById("comparison-card");
    if (res.input_meta && res.output_meta) {
        document.getElementById("cmp-before").innerText = `${res.input_meta.resolution} • ${res.input_meta.fps} • ${res.input_meta.size_mb} MB`;
        document.getElementById("cmp-after").innerText = `${res.output_meta.resolution} • ${res.output_meta.fps} • ${res.output_meta.size_mb} MB`;
        compCard.classList.remove("hidden");
    }
}

function switchPlayerTab(tab) {
    currentPlayerTab = tab;
    const player = document.getElementById("result-video-player");
    const placeholder = document.getElementById("video-placeholder");
    const tabOutput = document.getElementById("tab-player-output");
    const tabInput = document.getElementById("tab-player-input");

    if (tab === "output" && outputFileName) {
        tabOutput.className = "px-2.5 py-1 rounded-md bg-brand-600 text-white transition";
        tabInput.className = "px-2.5 py-1 rounded-md text-slate-400 hover:text-white transition";
        player.src = `/api/video/stream/${encodeURIComponent(outputFileName)}?type=output`;
    } else if (tab === "input" && (selectedFileName || selectedFilePath)) {
        tabInput.className = "px-2.5 py-1 rounded-md bg-accent-600 text-white transition";
        tabOutput.className = "px-2.5 py-1 rounded-md text-slate-400 hover:text-white transition";
        const pathParam = selectedFilePath ? `&path=${encodeURIComponent(selectedFilePath)}` : '';
        player.src = `/api/video/stream/${encodeURIComponent(selectedFileName)}?type=input${pathParam}`;
    }

    player.classList.remove("hidden");
    placeholder.classList.add("hidden");
    player.play().catch(() => {});
}

// ==========================================
// 5. PHÍM TẮT & MODALS
// ==========================================
function setupKeyboardShortcuts() {
    document.addEventListener("keydown", (e) => {
        // Ctrl + Enter để Bắt đầu
        if (e.ctrlKey && e.key === "Enter") {
            e.preventDefault();
            const btnStart = document.getElementById("btn-start");
            if (btnStart && !btnStart.disabled) {
                startProcessing();
            }
        }
        // Esc để đóng modal hoặc abort
        if (e.key === "Escape") {
            closeSystemModal();
            closeHelpModal();
        }
    });
}

function openSystemModal() {
    fetchGpuStatus();
    document.getElementById("system-modal").classList.remove("hidden");
}

function closeSystemModal() {
    document.getElementById("system-modal").classList.add("hidden");
}

function openHelpModal() {
    document.getElementById("help-modal").classList.remove("hidden");
}

function closeHelpModal() {
    document.getElementById("help-modal").classList.add("hidden");
}
