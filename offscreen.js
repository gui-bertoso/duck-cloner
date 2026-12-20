let archive = null;

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    if (request.target !== "offscreenZip") return;

    if (request.action === "zipStart") {
        archive = new JSZip();
        sendResponse({ success: true });
        return;
    }

    if (request.action === "zipAddFile") {
        if (!archive) {
            sendResponse({ success: false, error: "ZIP archive was not initialized." });
            return;
        }
        archive.file(request.path, request.data, request.base64 ? { base64: true } : undefined);
        sendResponse({ success: true });
        return;
    }

    if (request.action === "zipBuild") {
        CatClonerExporter.build({ jobId: request.jobId }, entries => {
            const zip = new JSZip();
            entries.forEach(entry => zip.file(entry.path, entry.data));
            return toBlobUrl(zip);
        })
            .then(result => sendResponse({ success: true, ...result }))
            .catch(error => sendResponse({
                success: false,
                error: error instanceof Error ? error.message : String(error)
            }));
        return true;
    }

    if (request.action === "zipFinalize") {
        finalizeArchive(request.filename)
            .then(blobUrl => sendResponse({ success: true, blobUrl }))
            .catch(error => sendResponse({
                success: false,
                error: error instanceof Error ? error.message : String(error)
            }));
        return true;
    }
});

async function toBlobUrl(zip) {
    const blob = await zip.generateAsync({
        type: "blob",
        compression: "DEFLATE",
        compressionOptions: { level: 6 }
    });
    const blobUrl = URL.createObjectURL(blob);
    // Long enough for every part of a split capture to be handed to the download manager.
    setTimeout(() => URL.revokeObjectURL(blobUrl), 600000);
    return blobUrl;
}

async function finalizeArchive() {
    if (!archive) throw new Error("ZIP archive was not initialized.");
    const zip = archive;
    archive = null;
    return toBlobUrl(zip);
}
