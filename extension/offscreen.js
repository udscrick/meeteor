let mediaRecorder;
let audioContext;
let ws;
let currentTabStream;
let currentMicStream;

chrome.runtime.onMessage.addListener(async (request, sender, sendResponse) => {
    if (request.action === "startOffscreenRecording") {
        await startCapture(request.streamId);
    } else if (request.action === "stopOffscreenRecording") {
        stopCapture();
    }
});

async function startCapture(streamId) {
    try {
        const tabStream = await navigator.mediaDevices.getUserMedia({
            audio: {
                mandatory: {
                    chromeMediaSource: 'tab',
                    chromeMediaSourceId: streamId
                }
            },
            video: false
        });
        currentTabStream = tabStream;

        let micStream;
        try {
            micStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            currentMicStream = micStream;
        } catch (err) {
            console.warn("Could not capture microphone, only tab audio will be used.", err);
        }

        audioContext = new AudioContext();
        const dest = audioContext.createMediaStreamDestination();

        // 1. Play tab audio to user so it's not muted, and mix into destination
        const tabSource = audioContext.createMediaStreamSource(tabStream);
        tabSource.connect(audioContext.destination);
        tabSource.connect(dest);

        // 2. Mix microphone into destination (but NOT to audioContext.destination to avoid echo)
        if (micStream) {
            const micSource = audioContext.createMediaStreamSource(micStream);
            micSource.connect(dest);
        }

        // Connect WebSocket to local backend
        ws = new WebSocket('ws://localhost:8000/record');
        
        ws.onopen = () => {
            console.log("WebSocket connected to backend.");
            // Use the mixed stream destination!
            mediaRecorder = new MediaRecorder(dest.stream, { mimeType: 'audio/webm;codecs=opus' });
            
            mediaRecorder.ondataavailable = (event) => {
                if (event.data.size > 0 && ws.readyState === WebSocket.OPEN) {
                    ws.send(event.data);
                }
            };
            
            mediaRecorder.start(1000); // 1-second chunks
        };

        ws.onerror = (e) => {
            console.error("WebSocket error:", e);
            chrome.runtime.sendMessage({ action: "recordingError", message: "Failed to connect to backend server on port 8000." });
        };
        
        ws.onclose = () => {
            console.log("WebSocket closed");
        };

    } catch (e) {
        console.error("Error starting capture:", e);
        chrome.runtime.sendMessage({ action: "recordingError", message: "Failed to get user media: " + e.message });
    }
}

function stopCapture() {
    if (mediaRecorder && mediaRecorder.state !== "inactive") {
        mediaRecorder.onstop = () => {
            if (ws && ws.readyState !== WebSocket.CLOSED) {
                ws.close();
            }
            if (audioContext) {
                audioContext.close();
            }
            if (currentTabStream) {
                currentTabStream.getTracks().forEach(t => t.stop());
                currentTabStream = null;
            }
            if (currentMicStream) {
                currentMicStream.getTracks().forEach(t => t.stop());
                currentMicStream = null;
            }
        };
        mediaRecorder.stop();
    } else {
        if (ws && ws.readyState !== WebSocket.CLOSED) ws.close();
        if (audioContext) audioContext.close();
        if (currentTabStream) {
            currentTabStream.getTracks().forEach(t => t.stop());
            currentTabStream = null;
        }
        if (currentMicStream) {
            currentMicStream.getTracks().forEach(t => t.stop());
            currentMicStream = null;
        }
    }
}
