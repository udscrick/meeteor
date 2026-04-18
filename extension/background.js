let recording = false;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.action === "getState") {
        sendResponse({ recording: recording });
        return true;
    }

    if (request.action === "startRecording") {
        startRecording(request.targetTabId).catch(err => {
            console.error("Failed to start:", err);
            recording = false;
            chrome.runtime.sendMessage({ action: "recordingError", message: err.message });
        });
        return true;
    }

    if (request.action === "stopRecording") {
        stopRecording();
        return true;
    }
});

async function startRecording(targetTabId) {
    if (recording) return;

    const constOffscreenUrl = chrome.runtime.getURL('offscreen.html');
    const existingContexts = await chrome.runtime.getContexts({
        contextTypes: ['OFFSCREEN_DOCUMENT'],
        documentUrls: [constOffscreenUrl]
    });
    
    if (existingContexts.length === 0) {
        await chrome.offscreen.createDocument({
            url: 'offscreen.html',
            reasons: [chrome.offscreen.Reason.USER_MEDIA],
            justification: 'Recording tab audio to send for AI transcription'
        });
    }

    const streamId = await new Promise((resolve, reject) => {
        chrome.tabCapture.getMediaStreamId({ targetTabId: targetTabId }, (id) => {
            if (chrome.runtime.lastError) {
                reject(chrome.runtime.lastError);
            } else {
                resolve(id);
            }
        });
    });

    if (!streamId) {
         throw new Error("Failed to get stream ID. Ensure you have active tab permission.");
    }

    recording = true;
    
    chrome.runtime.sendMessage({
        action: "startOffscreenRecording",
        streamId: streamId
    });
    
    chrome.runtime.sendMessage({ action: "recordingStarted" });
}

async function stopRecording() {
    if (!recording) return;
    recording = false;
    
    chrome.runtime.sendMessage({
        action: "stopOffscreenRecording"
    });
    
    try {
        await chrome.offscreen.closeDocument();
    } catch(e) {
        console.warn("Offscreen doc may already be closed", e);
    }
    
    chrome.runtime.sendMessage({ action: "recordingStopped" });
}
