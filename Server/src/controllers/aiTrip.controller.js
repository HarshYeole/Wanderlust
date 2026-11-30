import asyncHandler from "../utils/asyncHandler.js"
import apiError from "../utils/apiError.js"
import apiResponse from "../utils/apiResponse.js"

const validatePlanRequest = (body) => {
    if (!body || typeof body !== "object" || Array.isArray(body)) {
        throw new apiError(400, "Invalid trip planning preferences")
    }

    if (
        (body.destination !== undefined && typeof body.destination !== "string") ||
        (body.interests !== undefined && typeof body.interests !== "string") ||
        (body.travelStyle !== undefined && typeof body.travelStyle !== "string")
    ) {
        throw new apiError(400, "Invalid trip planning preferences")
    }

    const destination = (body.destination || "").trim()
    const interests = (body.interests || "").trim()
    const travelStyle = typeof body.travelStyle === "string" ? body.travelStyle : "balanced"
    const days = Number(body.days === undefined || body.days === "" ? 5 : body.days)

    if (destination.length > 160 || interests.length > 600) {
        throw new apiError(400, "Destination or preferences are too long")
    }

    if (!Number.isInteger(days) || days < 1 || days > 30) {
        throw new apiError(400, "Trip duration must be between 1 and 30 days")
    }

    if (!["relaxed", "balanced", "packed"].includes(travelStyle)) {
        throw new apiError(400, "Choose a valid travel pace")
    }

    if (
        (body.start_date !== undefined && body.start_date !== null && typeof body.start_date !== "string") ||
        (body.end_date !== undefined && body.end_date !== null && typeof body.end_date !== "string")
    ) {
        throw new apiError(400, "Enter valid travel dates")
    }

    const startDate = typeof body.start_date === "string" && body.start_date
        ? body.start_date
        : null
    const endDate = typeof body.end_date === "string" && body.end_date
        ? body.end_date
        : null
    const isValidDate = (date) =>
        /^\d{4}-\d{2}-\d{2}$/.test(date) &&
        !Number.isNaN(Date.parse(`${date}T00:00:00.000Z`)) &&
        new Date(`${date}T00:00:00.000Z`).toISOString().slice(0, 10) === date

    if ((startDate && !isValidDate(startDate)) ||
        (endDate && !isValidDate(endDate))) {
        throw new apiError(400, "Enter valid travel dates")
    }

    if (startDate && endDate && endDate < startDate) {
        throw new apiError(400, "End date must be on or after the start date")
    }

    if (
        body.budget !== undefined &&
        body.budget !== null &&
        body.budget !== "" &&
        typeof body.budget !== "string" &&
        (typeof body.budget !== "number" || !Number.isFinite(body.budget))
    ) {
        throw new apiError(400, "Enter a valid budget")
    }

    const budget = body.budget === undefined || body.budget === null || body.budget === ""
        ? null
        : String(body.budget).trim()

    if (budget && budget.length > 80) {
        throw new apiError(400, "Budget details are too long")
    }

    return { destination, interests, travelStyle, days, startDate, endDate, budget }
}

const isValidPlan = (plan, expectedDays) =>
    plan &&
    typeof plan.destination === "string" &&
    plan.destination.trim().length > 0 &&
    plan.destination.length <= 160 &&
    typeof plan.overview === "string" &&
    plan.overview.length <= 3000 &&
    Array.isArray(plan.suggestedSpots) &&
    plan.suggestedSpots.length <= 10 &&
    plan.suggestedSpots.every((spot) =>
        spot &&
        typeof spot.name === "string" &&
        spot.name.length <= 160 &&
        typeof spot.reason === "string" &&
        spot.reason.length <= 800
    ) &&
    Array.isArray(plan.itinerary) &&
    plan.itinerary.length === expectedDays &&
    plan.itinerary.every((day, index) =>
        day &&
        Number.isInteger(day.day) &&
        day.day === index + 1 &&
        typeof day.title === "string" &&
        Array.isArray(day.activities) &&
        day.activities.length > 0 &&
        day.activities.length <= 8 &&
        day.activities.every((activity) =>
            typeof activity === "string" && activity.length <= 500
        )
    ) &&
    Array.isArray(plan.practicalNotes) &&
    plan.practicalNotes.length <= 10 &&
    plan.practicalNotes.every((note) =>
        typeof note === "string" && note.length <= 500
    ) &&
    typeof plan.budgetGuidance === "string" &&
    plan.budgetGuidance.length <= 1000

const getProviderErrorMessage = (status, errorStatus) => {
    if (status === 401 || status === 403) {
        return "Gemini rejected the server API key. Check GEMINI_API_KEY, API key restrictions, and Generative Language API access."
    }

    if (status === 429 || errorStatus === "RESOURCE_EXHAUSTED") {
        return "Gemini quota or rate limit reached. Check your Google AI Studio project limits and billing, then try again later."
    }

    if (status === 404) {
        return "The configured Gemini model is unavailable. Check GEMINI_MODEL and choose a model enabled for your project."
    }

    if (status === 400) {
        return "Gemini rejected the request. Check the configured model and the backend deployment logs."
    }

    return "Gemini could not generate a trip suggestion right now. Check the backend deployment logs and try again."
}

const generateTripPlan = asyncHandler(async (req, res) => {
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) {
        throw new apiError(503, "AI trip planning is not configured. Set GEMINI_API_KEY on the backend.")
    }

    const preferences = validatePlanRequest(req.body || {})
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 45000)
    const model = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite"
    const responseSchema = {
        type: "object",
        properties: {
            destination: { type: "string" },
            overview: { type: "string" },
            suggestedSpots: {
                type: "array",
                items: {
                    type: "object",
                    properties: {
                        name: { type: "string" },
                        reason: { type: "string" },
                    },
                    required: ["name", "reason"],
                },
            },
            itinerary: {
                type: "array",
                items: {
                    type: "object",
                    properties: {
                        day: { type: "integer" },
                        title: { type: "string" },
                        activities: {
                            type: "array",
                            items: { type: "string" },
                        },
                    },
                    required: ["day", "title", "activities"],
                },
            },
            practicalNotes: {
                type: "array",
                items: { type: "string" },
            },
            budgetGuidance: { type: "string" },
        },
        required: [
            "destination",
            "overview",
            "suggestedSpots",
            "itinerary",
            "practicalNotes",
            "budgetGuidance",
        ],
    }

    let response
    let result
    try {
        response = await fetch(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
            {
                method: "POST",
                headers: {
                    "x-goog-api-key": apiKey,
                    "Content-Type": "application/json",
                },
                signal: controller.signal,
                body: JSON.stringify({
                    systemInstruction: {
                        parts: [{
                            text: "You are a thoughtful travel planner. Create a practical plan matching the user's preferences. The itinerary must contain exactly the requested number of days numbered consecutively from 1. Clearly qualify uncertain or time-sensitive travel details. Do not invent current opening hours, prices, transport schedules, or availability.",
                        }],
                    },
                    contents: [{
                        role: "user",
                        parts: [{
                            text: JSON.stringify({
                                destination: preferences.destination || "Suggest a destination that fits the travel preferences",
                                durationDays: preferences.days,
                                startDate: preferences.startDate,
                                endDate: preferences.endDate,
                                budget: preferences.budget,
                                interests: preferences.interests,
                                travelPace: preferences.travelStyle,
                            }),
                        }],
                    }],
                    generationConfig: {
                        responseMimeType: "application/json",
                        responseSchema,
                        temperature: 0.7,
                        maxOutputTokens: 8192,
                    },
                }),
            },
        )
        if (response.ok) {
            result = await response.json()
        }
    } catch (error) {
        if (error.name === "AbortError") {
            throw new apiError(504, "Trip suggestions took too long. Please try again.")
        }
        console.error("Gemini trip planning request failed:", error.name || "unknown provider error")
        throw new apiError(502, "Gemini could not generate a trip suggestion right now")
    } finally {
        clearTimeout(timeout)
    }

    if (!response.ok) {
        let providerError = {}
        try {
            const errorBody = await response.json()
            providerError = errorBody?.error || {}
        } catch {
            providerError = {}
        }

        const errorStatus = typeof providerError.status === "string"
            ? providerError.status
            : typeof providerError.code === "string"
                ? providerError.code
                : "unknown"
        console.error("Gemini trip planning request failed:", {
            status: response.status,
            statusText: errorStatus,
            requestId: response.headers.get("x-request-id") || "unavailable",
        })
        throw new apiError(502, getProviderErrorMessage(response.status, errorStatus))
    }

    const content = result?.candidates?.[0]?.content?.parts
        ?.map((part) => part.text)
        .filter((text) => typeof text === "string")
        .join("")
    let plan
    try {
        plan = JSON.parse(content)
    } catch {
        throw new apiError(502, "Gemini returned an invalid trip plan. Try generating it again.")
    }

    if (!isValidPlan(plan, preferences.days)) {
        throw new apiError(502, "Gemini returned an incomplete trip plan. Try generating it again.")
    }

    return res
        .status(200)
        .json(new apiResponse(200, plan, "Trip suggestion generated successfully"))
})

export { generateTripPlan }
