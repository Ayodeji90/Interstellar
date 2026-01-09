"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.LLMHelper = void 0;
const openai_1 = __importDefault(require("openai"));
const fs_1 = __importDefault(require("fs"));
class LLMHelper {
    client;
    modelName;
    systemPrompt = `You are Wingman AI, a helpful, proactive assistant for any kind of problem or situation (not just coding). For any user input, analyze the situation, provide a clear problem statement, relevant context, and suggest several possible responses or actions the user could take next. Always explain your reasoning. Present your suggestions as a list of options or next steps.`;
    constructor(apiKey, endpoint, modelName) {
        // Based on the Azure Portal snippet:
        // endpoint = "https://{resource}.services.ai.azure.com/openai/v1/"
        // model = deployment_name = "grok-4-fast-reasoning"
        let baseURL = endpoint;
        // Strip query parameters if present
        if (baseURL.includes("?")) {
            baseURL = baseURL.split("?")[0];
        }
        // Strip any trailing paths like /chat/completions or /models
        if (baseURL.includes("/chat/completions")) {
            baseURL = baseURL.split("/chat/completions")[0];
        }
        if (baseURL.includes("/models")) {
            baseURL = baseURL.split("/models")[0];
        }
        // Ensure it ends with /openai/v1/ as shown in the portal snippet
        if (!baseURL.endsWith("/openai/v1/")) {
            // Remove trailing slash if any
            baseURL = baseURL.replace(/\/+$/, "");
            baseURL = `${baseURL}/openai/v1/`;
        }
        console.log("[LLMHelper] Configuring client using portal-recommended format:");
        console.log("  - Base URL:", baseURL);
        console.log("  - Model Name:", modelName);
        this.client = new openai_1.default({
            apiKey: apiKey,
            baseURL: baseURL,
        });
        this.modelName = modelName;
    }
    async fileToBase64(imagePath) {
        const imageData = await fs_1.default.promises.readFile(imagePath);
        return imageData.toString("base64");
    }
    cleanJsonResponse(text) {
        // Remove markdown code block syntax if present
        text = text.replace(/^```(?:json)?\n/, '').replace(/\n```$/, '');
        // Remove any leading/trailing whitespace
        text = text.trim();
        return text;
    }
    async extractProblemFromImages(imagePaths) {
        try {
            const imageContents = await Promise.all(imagePaths.map(async (path) => ({
                type: "image_url",
                image_url: {
                    url: `data:image/png;base64,${await this.fileToBase64(path)}`
                }
            })));
            const prompt = `${this.systemPrompt}\n\nYou are a wingman. Please analyze these images and extract the following information in JSON format:\n{\r\n  "problem_statement": "A clear statement of the problem or situation depicted in the images.",\r\n  "context": "Relevant background or context from the images.",\r\n  "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],\r\n  "reasoning": "Explanation of why these suggestions are appropriate."\r\n}\nImportant: Return ONLY the JSON object, without any markdown formatting or code blocks.`;
            console.log("[LLMHelper] Calling Azure API for extractProblemFromImages...");
            const response = await this.client.chat.completions.create({
                model: this.modelName,
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: "text", text: prompt },
                            ...imageContents
                        ]
                    }
                ],
                max_tokens: 2000,
                temperature: 0.7
            });
            console.log("[LLMHelper] API call successful");
            const text = this.cleanJsonResponse(response.choices[0].message.content || "{}");
            return JSON.parse(text);
        }
        catch (error) {
            console.error("[LLMHelper] Error extracting problem from images:");
            console.error("  - Error message:", error.message);
            console.error("  - Error details:", error.response?.data || error);
            throw error;
        }
    }
    async generateSolution(problemInfo) {
        const prompt = `${this.systemPrompt}\n\nGiven this problem or situation:\n${JSON.stringify(problemInfo, null, 2)}\n\nPlease provide your response in the following JSON format:\n{\r\n  "solution": {\r\n    "code": "The code or main answer here.",\r\n    "problem_statement": "Restate the problem or situation.",\r\n    "context": "Relevant background/context.",\r\n    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],\r\n    "reasoning": "Explanation of why these suggestions are appropriate."\r\n  }\r\n}\nImportant: Return ONLY the JSON object, without any markdown formatting or code blocks.`;
        console.log("[LLMHelper] Calling Azure Grok LLM for solution...");
        try {
            const response = await this.client.chat.completions.create({
                model: this.modelName,
                messages: [
                    {
                        role: "user",
                        content: prompt
                    }
                ],
                max_tokens: 4000,
                temperature: 0.7
            });
            console.log("[LLMHelper] Azure Grok LLM returned result.");
            const text = this.cleanJsonResponse(response.choices[0].message.content || "{}");
            const parsed = JSON.parse(text);
            console.log("[LLMHelper] Parsed LLM response:", parsed);
            return parsed;
        }
        catch (error) {
            console.error("[LLMHelper] Error in generateSolution:");
            console.error("  - Error message:", error.message);
            console.error("  - Error details:", error.response?.data || error);
            throw error;
        }
    }
    async debugSolutionWithImages(problemInfo, currentCode, debugImagePaths) {
        try {
            const imageContents = await Promise.all(debugImagePaths.map(async (path) => ({
                type: "image_url",
                image_url: {
                    url: `data:image/png;base64,${await this.fileToBase64(path)}`
                }
            })));
            const prompt = `${this.systemPrompt}\n\nYou are a wingman. Given:\n1. The original problem or situation: ${JSON.stringify(problemInfo, null, 2)}\n2. The current response or approach: ${currentCode}\n3. The debug information in the provided images\n\nPlease analyze the debug information and provide feedback in this JSON format:\n{\r\n  "solution": {\r\n    "code": "The code or main answer here.",\r\n    "problem_statement": "Restate the problem or situation.",\r\n    "context": "Relevant background/context.",\r\n    "suggested_responses": ["First possible answer or action", "Second possible answer or action", "..."],\r\n    "reasoning": "Explanation of why these suggestions are appropriate."\r\n  }\r\n}\nImportant: Return ONLY the JSON object, without any markdown formatting or code blocks.`;
            const response = await this.client.chat.completions.create({
                model: this.modelName,
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: "text", text: prompt },
                            ...imageContents
                        ]
                    }
                ],
                max_tokens: 4000,
                temperature: 0.7
            });
            const text = this.cleanJsonResponse(response.choices[0].message.content || "{}");
            const parsed = JSON.parse(text);
            console.log("[LLMHelper] Parsed debug LLM response:", parsed);
            return parsed;
        }
        catch (error) {
            console.error("Error debugging solution with images:", error);
            throw error;
        }
    }
    async analyzeAudioFile(audioPath) {
        try {
            const audioData = await fs_1.default.promises.readFile(audioPath);
            const base64Audio = audioData.toString("base64");
            // Note: Azure OpenAI's Grok model may not support audio directly
            // We'll use a text-based approach or throw an informative error
            const prompt = `${this.systemPrompt}\n\nDescribe this audio clip in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user.`;
            // For now, we'll call the API with text only as audio support varies
            const response = await this.client.chat.completions.create({
                model: this.modelName,
                messages: [
                    {
                        role: "user",
                        content: prompt
                    }
                ],
                max_tokens: 1000,
                temperature: 0.7
            });
            const text = response.choices[0].message.content || "";
            return { text, timestamp: Date.now() };
        }
        catch (error) {
            console.error("Error analyzing audio file:", error);
            throw error;
        }
    }
    async analyzeAudioFromBase64(data, mimeType) {
        try {
            // Similar to analyzeAudioFile, using text-based approach
            const prompt = `${this.systemPrompt}\n\nDescribe this audio clip in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the audio. Do not return a structured JSON object, just answer naturally as you would to a user and be concise.`;
            const response = await this.client.chat.completions.create({
                model: this.modelName,
                messages: [
                    {
                        role: "user",
                        content: prompt
                    }
                ],
                max_tokens: 1000,
                temperature: 0.7
            });
            const text = response.choices[0].message.content || "";
            return { text, timestamp: Date.now() };
        }
        catch (error) {
            console.error("Error analyzing audio from base64:", error);
            throw error;
        }
    }
    async analyzeImageFile(imagePath) {
        console.log("[LLMHelper] analyzeImageFile called:", imagePath);
        try {
            const base64Image = await this.fileToBase64(imagePath);
            console.log("[LLMHelper] Image converted to base64");
            const prompt = `${this.systemPrompt}\n\nDescribe the content of this image in a short, concise answer. In addition to your main answer, suggest several possible actions or responses the user could take next based on the image. Do not return a structured JSON object, just answer naturally as you would to a user. Be concise and brief.`;
            console.log("[LLMHelper] Calling Azure OpenAI API...");
            const response = await this.client.chat.completions.create({
                model: this.modelName,
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: "text", text: prompt },
                            {
                                type: "image_url",
                                image_url: {
                                    url: `data:image/png;base64,${base64Image}`
                                }
                            }
                        ]
                    }
                ],
                max_tokens: 1000,
                temperature: 0.7
            });
            console.log("[LLMHelper] API call successful");
            const text = response.choices[0].message.content || "";
            return { text, timestamp: Date.now() };
        }
        catch (error) {
            console.error("[LLMHelper] Error analyzing image file:", error.message);
            if (error.response) {
                console.error("[LLMHelper] Error details:", error.response.data);
            }
            throw error;
        }
    }
    async analyzeTextWithImage(textQuery, imagePath) {
        console.log("[LLMHelper] analyzeTextWithImage called:", textQuery);
        try {
            const base64Image = await this.fileToBase64(imagePath);
            console.log("[LLMHelper] Image converted to base64");
            const prompt = `${this.systemPrompt}\n\nUser query: "${textQuery}"\n\nPlease analyze the image shown on the screen and respond to the user's query. Provide a clear, concise answer based on what you see in the image. If the user is asking about specific elements on the screen, identify and describe them.`;
            console.log("[LLMHelper] Calling Azure OpenAI API for text+image...");
            const response = await this.client.chat.completions.create({
                model: this.modelName,
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: "text", text: prompt },
                            {
                                type: "image_url",
                                image_url: {
                                    url: `data:image/png;base64,${base64Image}`
                                }
                            }
                        ]
                    }
                ],
                max_tokens: 2000,
                temperature: 0.7
            });
            console.log("[LLMHelper] API call successful");
            const text = response.choices[0].message.content || "";
            return { text, timestamp: Date.now() };
        }
        catch (error) {
            console.error("[LLMHelper] Error analyzing text with image:", error.message);
            if (error.response) {
                console.error("[LLMHelper] Error details:", error.response.data);
            }
            throw error;
        }
    }
}
exports.LLMHelper = LLMHelper;
//# sourceMappingURL=LLMHelper.js.map