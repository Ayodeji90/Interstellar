"use strict";
// ProcessingHelper.ts
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.ProcessingHelper = void 0;
const LLMHelper_1 = require("./LLMHelper");
const dotenv_1 = __importDefault(require("dotenv"));
dotenv_1.default.config();
const isDev = process.env.NODE_ENV === "development";
const isDevTest = process.env.IS_DEV_TEST === "true";
const MOCK_API_WAIT_TIME = Number(process.env.MOCK_API_WAIT_TIME) || 500;
class ProcessingHelper {
    appState;
    llmHelper;
    currentProcessingAbortController = null;
    currentExtraProcessingAbortController = null;
    constructor(appState) {
        this.appState = appState;
        const apiKey = process.env.AZURE_API_KEY;
        const endpoint = process.env.AZURE_ENDPOINT;
        const modelName = process.env.AZURE_MODEL || "grok-4-fast-reasoning";
        if (!apiKey) {
            throw new Error("AZURE_API_KEY not found in environment variables");
        }
        if (!endpoint) {
            throw new Error("AZURE_ENDPOINT not found in environment variables");
        }
        this.llmHelper = new LLMHelper_1.LLMHelper(apiKey, endpoint, modelName);
        console.log("[ProcessingHelper] Initialized with endpoint:", endpoint);
    }
    async processScreenshots() {
        console.log("[ProcessingHelper] processScreenshots() triggered");
        const mainWindow = this.appState.getMainWindow();
        if (!mainWindow) {
            console.log("[ProcessingHelper] No main window found");
            return;
        }
        const view = this.appState.getView();
        console.log("[ProcessingHelper] Current view:", view);
        if (view === "queue") {
            const screenshotQueue = this.appState.getScreenshotHelper().getScreenshotQueue();
            console.log("[ProcessingHelper] Screenshot queue length:", screenshotQueue.length);
            if (screenshotQueue.length === 0) {
                mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.NO_SCREENSHOTS);
                return;
            }
            // Check if last screenshot is an audio file
            const allPaths = this.appState.getScreenshotHelper().getScreenshotQueue();
            const lastPath = allPaths[allPaths.length - 1];
            console.log("[ProcessingHelper] lastPath:", lastPath);
            if (lastPath.endsWith('.mp3') || lastPath.endsWith('.wav')) {
                console.log("[ProcessingHelper] Detected audio file");
                mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_START);
                this.appState.setView('solutions');
                try {
                    const audioResult = await this.llmHelper.analyzeAudioFile(lastPath);
                    console.log("[ProcessingHelper] Audio result received");
                    mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.PROBLEM_EXTRACTED, audioResult);
                    this.appState.setProblemInfo({ problem_statement: audioResult.text, input_format: {}, output_format: {}, constraints: [], test_cases: [] });
                    return;
                }
                catch (err) {
                    console.error('[ProcessingHelper] Audio processing error:', err);
                    mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, err.message);
                    return;
                }
            }
            // NEW: Handle screenshot as plain text (like audio)
            console.log("[ProcessingHelper] Starting image processing");
            mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_START);
            this.appState.setView("solutions");
            this.currentProcessingAbortController = new AbortController();
            try {
                console.log("[ProcessingHelper] Calling analyzeImageFile...");
                const imageResult = await this.llmHelper.analyzeImageFile(lastPath);
                console.log("[ProcessingHelper] Image analysis complete");
                const problemInfo = {
                    problem_statement: imageResult.text,
                    input_format: { description: "Generated from screenshot", parameters: [] },
                    output_format: { description: "Generated from screenshot", type: "string", subtype: "text" },
                    complexity: { time: "N/A", space: "N/A" },
                    test_cases: [],
                    validation_type: "manual",
                    difficulty: "custom"
                };
                mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.PROBLEM_EXTRACTED, problemInfo);
                this.appState.setProblemInfo(problemInfo);
            }
            catch (error) {
                console.error("[ProcessingHelper] Image processing error:", error);
                mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, error.message);
            }
            finally {
                this.currentProcessingAbortController = null;
            }
            return;
        }
        else {
            // Debug mode
            const extraScreenshotQueue = this.appState.getScreenshotHelper().getExtraScreenshotQueue();
            if (extraScreenshotQueue.length === 0) {
                console.log("No extra screenshots to process");
                mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.NO_SCREENSHOTS);
                return;
            }
            mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.DEBUG_START);
            this.currentExtraProcessingAbortController = new AbortController();
            try {
                // Get problem info and current solution
                const problemInfo = this.appState.getProblemInfo();
                if (!problemInfo) {
                    throw new Error("No problem info available");
                }
                // Get current solution from state
                const currentSolution = await this.llmHelper.generateSolution(problemInfo);
                const currentCode = currentSolution.solution.code;
                // Debug the solution using vision model
                const debugResult = await this.llmHelper.debugSolutionWithImages(problemInfo, currentCode, extraScreenshotQueue);
                this.appState.setHasDebugged(true);
                mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.DEBUG_SUCCESS, debugResult);
            }
            catch (error) {
                console.error("Debug processing error:", error);
                mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.DEBUG_ERROR, error.message);
            }
            finally {
                this.currentExtraProcessingAbortController = null;
            }
        }
    }
    cancelOngoingRequests() {
        if (this.currentProcessingAbortController) {
            this.currentProcessingAbortController.abort();
            this.currentProcessingAbortController = null;
        }
        if (this.currentExtraProcessingAbortController) {
            this.currentExtraProcessingAbortController.abort();
            this.currentExtraProcessingAbortController = null;
        }
        this.appState.setHasDebugged(false);
    }
    async processAudioBase64(data, mimeType) {
        // Directly use LLMHelper to analyze inline base64 audio
        return this.llmHelper.analyzeAudioFromBase64(data, mimeType);
    }
    // Add audio file processing method
    async processAudioFile(filePath) {
        return this.llmHelper.analyzeAudioFile(filePath);
    }
    async processTextWithScreenshot(textQuery) {
        console.log("[ProcessingHelper] processTextWithScreenshot called:", textQuery);
        const mainWindow = this.appState.getMainWindow();
        if (!mainWindow)
            throw new Error("Main window not available");
        try {
            // Take a screenshot first
            console.log("[ProcessingHelper] Taking screenshot for text query...");
            const screenshotPath = await this.appState.takeScreenshot();
            console.log("[ProcessingHelper] Screenshot taken:", screenshotPath);
            // Switch to solutions view
            this.appState.setView('solutions');
            mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_START);
            // Analyze the text with the screenshot
            console.log("[ProcessingHelper] Calling analyzeTextWithImage...");
            const result = await this.llmHelper.analyzeTextWithImage(textQuery, screenshotPath);
            console.log("[ProcessingHelper] Analysis result received");
            // Create problem info structure for consistency
            const problemInfo = {
                problem_statement: `Query: ${textQuery}\n\nResponse: ${result.text}`,
                input_format: { description: "Text query with screenshot", parameters: [] },
                output_format: { description: "AI analysis", type: "string", subtype: "text" },
                complexity: { time: "N/A", space: "N/A" },
                test_cases: [],
                validation_type: "manual",
                difficulty: "custom"
            };
            mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.PROBLEM_EXTRACTED, problemInfo);
            this.appState.setProblemInfo(problemInfo);
            return result;
        }
        catch (error) {
            console.error("[ProcessingHelper] Error processing text with screenshot:", error);
            mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, error.message);
            throw error;
        }
    }
    getLLMHelper() {
        return this.llmHelper;
    }
}
exports.ProcessingHelper = ProcessingHelper;
//# sourceMappingURL=ProcessingHelper.js.map