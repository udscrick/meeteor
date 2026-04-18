document.addEventListener('DOMContentLoaded', async () => {
    const startBtn = document.getElementById('startBtn');
    const stopBtn = document.getElementById('stopBtn');
    const statusDiv = document.getElementById('status');
    const dashboardBtn = document.getElementById('dashboardBtn');

    dashboardBtn.addEventListener('click', () => {
        window.open('http://localhost:8000/', '_blank');
    });

    chrome.runtime.sendMessage({ action: "getState" }, (response) => {
        if (response && response.recording) {
            startBtn.style.display = 'none';
            stopBtn.style.display = 'block';
            statusDiv.innerText = "Recording in progress...";
            statusDiv.style.color = '#ea4335';
        }
    });

    startBtn.addEventListener('click', async () => {
        // Request microphone access from the user first
        try {
            await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch(e) {
            console.error("Microphone access denied or error:", e);
        }

        chrome.tabs.query({active: true, currentWindow: true}, function(tabs) {
            const currentTab = tabs[0];
            chrome.runtime.sendMessage({
                action: "startRecording",
                targetTabId: currentTab.id
            });
            startBtn.style.display = 'none';
            stopBtn.style.display = 'block';
            statusDiv.innerText = "Connecting to backend...";
            statusDiv.style.color = '#fbbc04';
        });
    });

    stopBtn.addEventListener('click', () => {
        chrome.runtime.sendMessage({ action: "stopRecording" });
        startBtn.style.display = 'block';
        stopBtn.style.display = 'none';
        statusDiv.innerText = "Finalizing summary...";
        statusDiv.style.color = '#1a73e8';
        setTimeout(() => {
            statusDiv.innerText = "Ready to capture...";
            statusDiv.style.color = '#5f6368';
        }, 5000);
    });

    chrome.runtime.onMessage.addListener((request) => {
         if (request.action === "recordingStarted") {
             statusDiv.innerText = "Recording in progress...";
             statusDiv.style.color = '#ea4335';
         } else if (request.action === "recordingStopped") {
             startBtn.style.display = 'block';
             stopBtn.style.display = 'none';
         } else if (request.action === "recordingError") {
             startBtn.style.display = 'block';
             stopBtn.style.display = 'none';
             statusDiv.innerText = "Error: " + request.message;
             statusDiv.style.color = '#ea4335';
         }
    });
});
