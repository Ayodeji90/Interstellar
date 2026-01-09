// ProcessingHelper.ts

import { AppState } from "./main"
import { LLMHelper } from "./LLMHelper"
import dotenv from "dotenv"

dotenv.config()

const isDev = process.env.NODE_ENV === "development"
const isDevTest = process.env.IS_DEV_TEST === "true"
const MOCK_API_WAIT_TIME = Number(process.env.MOCK_API_WAIT_TIME) || 500

export class ProcessingHelper {
  private appState: AppState
  private llmHelper: LLMHelper
  private currentProcessingAbortController: AbortController | null = null
  private currentExtraProcessingAbortController: AbortController | null = null

  constructor(appState: AppState) {
    this.appState = appState
    const apiKey = process.env.AZURE_API_KEY
    const endpoint = process.env.AZURE_ENDPOINT
    const modelName = process.env.AZURE_MODEL || "grok-4-fast-reasoning"

    if (!apiKey) {
      throw new Error("AZURE_API_KEY not found in environment variables")
    }
    if (!endpoint) {
      throw new Error("AZURE_ENDPOINT not found in environment variables")
    }

    this.llmHelper = new LLMHelper(apiKey, endpoint, modelName)
    console.log("[ProcessingHelper] Initialized with endpoint:", endpoint)
  }

  public async processScreenshots(): Promise<void> {
    console.log("[ProcessingHelper] processScreenshots() triggered")
    const mainWindow = this.appState.getMainWindow()
    if (!mainWindow) {
      console.log("[ProcessingHelper] No main window found")
      return
    }

    const view = this.appState.getView()
    console.log("[ProcessingHelper] Current view:", view)

    if (view === "queue") {
      const screenshotQueue = this.appState.getScreenshotHelper().getScreenshotQueue()
      console.log("[ProcessingHelper] Screenshot queue length:", screenshotQueue.length)
      if (screenshotQueue.length === 0) {
        mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.NO_SCREENSHOTS)
        return
      }

      // Check if last screenshot is an audio file
      const allPaths = this.appState.getScreenshotHelper().getScreenshotQueue();
      const lastPath = allPaths[allPaths.length - 1];
      console.log("[ProcessingHelper] lastPath:", lastPath)
      if (lastPath.endsWith('.mp3') || lastPath.endsWith('.wav')) {
        console.log("[ProcessingHelper] Detected audio file")
        mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_START);
        this.appState.setView('solutions');
        try {
          const audioResult = await this.llmHelper.analyzeAudioFile(lastPath);
          console.log("[ProcessingHelper] Audio result received")
          mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.PROBLEM_EXTRACTED, audioResult);
          this.appState.setProblemInfo({ problem_statement: audioResult.text, input_format: {}, output_format: {}, constraints: [], test_cases: [] });
          return;
        } catch (err: any) {
          console.error('[ProcessingHelper] Audio processing error:', err);
          mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, err.message);
          return;
        }
      }

      // NEW: Handle screenshot as plain text (like audio)
      console.log("[ProcessingHelper] Starting image processing")
      mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_START)
      this.appState.setView("solutions")
      this.currentProcessingAbortController = new AbortController()
      try {
        console.log("[ProcessingHelper] Calling analyzeImageFile...")
        const imageResult = await this.llmHelper.analyzeImageFile(lastPath);
        console.log("[ProcessingHelper] Image analysis complete")
        const problemInfo = {
          problem_statement: imageResult.text,
          input_format: { description: "Generated from screenshot", parameters: [] as any[] },
          output_format: { description: "Generated from screenshot", type: "string", subtype: "text" },
          complexity: { time: "N/A", space: "N/A" },
          test_cases: [] as any[],
          validation_type: "manual",
          difficulty: "custom"
        };
        mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.PROBLEM_EXTRACTED, problemInfo);
        this.appState.setProblemInfo(problemInfo);
      } catch (error: any) {
        console.error("[ProcessingHelper] Image processing error:", error)
        mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, error.message)
      } finally {
        this.currentProcessingAbortController = null
      }
      return;
    } else {
      // Debug mode
      const extraScreenshotQueue = this.appState.getScreenshotHelper().getExtraScreenshotQueue()
      if (extraScreenshotQueue.length === 0) {
        console.log("No extra screenshots to process")
        mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.NO_SCREENSHOTS)
        return
      }

      mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.DEBUG_START)
      this.currentExtraProcessingAbortController = new AbortController()

      try {
        // Get problem info and current solution
        const problemInfo = this.appState.getProblemInfo()
        if (!problemInfo) {
          throw new Error("No problem info available")
        }

        // Get current solution from state
        const currentSolution = await this.llmHelper.generateSolution(problemInfo)
        const currentCode = currentSolution.solution.code

        // Debug the solution using vision model
        const debugResult = await this.llmHelper.debugSolutionWithImages(
          problemInfo,
          currentCode,
          extraScreenshotQueue
        )

        this.appState.setHasDebugged(true)
        mainWindow.webContents.send(
          this.appState.PROCESSING_EVENTS.DEBUG_SUCCESS,
          debugResult
        )

      } catch (error: any) {
        console.error("Debug processing error:", error)
        mainWindow.webContents.send(
          this.appState.PROCESSING_EVENTS.DEBUG_ERROR,
          error.message
        )
      } finally {
        this.currentExtraProcessingAbortController = null
      }
    }
  }

  public cancelOngoingRequests(): void {
    if (this.currentProcessingAbortController) {
      this.currentProcessingAbortController.abort()
      this.currentProcessingAbortController = null
    }

    if (this.currentExtraProcessingAbortController) {
      this.currentExtraProcessingAbortController.abort()
      this.currentExtraProcessingAbortController = null
    }

    this.appState.setHasDebugged(false)
  }

  public async processAudioBase64(data: string, mimeType: string) {
    // Directly use LLMHelper to analyze inline base64 audio
    return this.llmHelper.analyzeAudioFromBase64(data, mimeType);
  }

  // Add audio file processing method
  public async processAudioFile(filePath: string) {
    return this.llmHelper.analyzeAudioFile(filePath);
  }

  public async processTextWithScreenshot(textQuery: string) {
    console.log("[ProcessingHelper] processTextWithScreenshot called:", textQuery)
    const mainWindow = this.appState.getMainWindow()
    if (!mainWindow) throw new Error("Main window not available")

    try {
      // Take a screenshot first
      console.log("[ProcessingHelper] Taking screenshot for text query...")
      const screenshotPath = await this.appState.takeScreenshot()
      console.log("[ProcessingHelper] Screenshot taken:", screenshotPath)

      // Switch to solutions view
      this.appState.setView('solutions')
      mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_START)

      // Analyze the text with the screenshot
      console.log("[ProcessingHelper] Calling analyzeTextWithImage...")
      const result = await this.llmHelper.analyzeTextWithImage(textQuery, screenshotPath)
      console.log("[ProcessingHelper] Analysis result received")

      // Create problem info structure for consistency
      const problemInfo = {
        problem_statement: `Query: ${textQuery}\n\nResponse: ${result.text}`,
        input_format: { description: "Text query with screenshot", parameters: [] as any[] },
        output_format: { description: "AI analysis", type: "string", subtype: "text" },
        complexity: { time: "N/A", space: "N/A" },
        test_cases: [] as any[],
        validation_type: "manual",
        difficulty: "custom"
      }

      mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.PROBLEM_EXTRACTED, problemInfo)
      this.appState.setProblemInfo(problemInfo)

      return result
    } catch (error: any) {
      console.error("[ProcessingHelper] Error processing text with screenshot:", error)
      mainWindow.webContents.send(this.appState.PROCESSING_EVENTS.INITIAL_SOLUTION_ERROR, error.message)
      throw error
    }
  }

  public getLLMHelper() {
    return this.llmHelper;
  }
}
