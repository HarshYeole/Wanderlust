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

const getProviderErrorMessage = (status, errorCode) => {
    if (status === 401) {
        return "OpenAI rejected the server API key. Check OPENAI_API_KEY in the backend deployment and redeploy."
    }

    if (status === 403) {
        return errorCode === "insufficient_permissions"
            ? "This OpenAI key lacks permission. Enable Write access for the Chat Completions API."
            : "OpenAI denied this request. Check the key's project access and Chat Completions permissions."
    }

    if (status === 429) {
        return errorCode === "insufficient_quota"
            ? "OpenAI API quota is unavailable. Check billing, credits, and project usage limits."
            : "OpenAI rate limit reached. Wait briefly and try again."
    }

    if (status === 404 || errorCode === "model_not_found") {
        return "The configured OpenAI model is unavailable. Remove OPENAI_MODEL or set it to a model available to your project."
    }

    if (status === 400) {
        return "OpenAI rejected the request. Check the configured model and Chat Completions API access."
    }

    return "OpenAI could not generate a trip suggestion right now. Check the backend deployment logs and try again."
}

const generateTripPlan = asyncHandler(async (req, res) => {
    const apiKey = process.env.OPENAI_API_KEY
    if (!apiKey) {
        throw new apiError(503, "AI trip planning is not configured on the server")
    }

    const preferences = validatePlanRequest(req.body || {})
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 45000)

    let response
    let result
    try {
        response = await fetch("https://api.openai.com/v1/chat/completions", {
            method: "POST",
            headers: {
                Authorization: `Bearer ${apiKey}`,
                "Content-Type": "application/json",
            },
            signal: controller.signal,
            body: JSON.stringify({
                model: process.env.OPENAI_MODEL || "gpt-4o-mini",
                response_format: { type: "json_object" },
                temperature: 0.7,
                max_tokens: 8000,
                messages: [
                    {
                        role: "system",
                        content: "You are a thoughtful travel planner. Return only a JSON object with destination (string), overview (string), suggestedSpots (array of objects with name and reason strings), itinerary (array of objects with day (integer), title (string), activities (array of strings)), practicalNotes (array of strings), and budgetGuidance (string). The itinerary must contain exactly durationDays entries numbered consecutively from 1. Make suggestions fit the travel pace and interests, and clearly qualify uncertain or time-sensitive travel details. Do not invent current opening hours, prices, transport schedules, or availability.",
                    },
                    {
                        role: "user",
                        content: JSON.stringify({
                            destination: preferences.destination || "Suggest a destination that fits the travel preferences",
                            durationDays: preferences.days,
                            startDate: preferences.startDate,
                            endDate: preferences.endDate,
                            budget: preferences.budget,
                            interests: preferences.interests,
                            travelPace: preferences.travelStyle,
                        }),
                    },
                ],
            }),
        })
        if (response.ok) {
            result = await response.json()
        }
    } catch (error) {
        if (error.name === "AbortError") {
            throw new apiError(504, "Trip suggestions took too long. Please try again.")
        }
        console.error("AI trip planning request failed:", error.name || "unknown provider error")
        throw new apiError(502, "Unable to generate trip suggestions right now")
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

        const errorCode = typeof providerError.code === "string"
            ? providerError.code
            : typeof providerError.type === "string"
                ? providerError.type
                : "unknown"
        console.error("OpenAI trip planning request failed:", {
            status: response.status,
            code: errorCode,
            requestId: response.headers.get("x-request-id") || "unavailable",
        })
        throw new apiError(502, getProviderErrorMessage(response.status, errorCode))
    }

    const content = result?.choices?.[0]?.message?.content
    let plan
    try {
        plan = JSON.parse(content)
    } catch {
        throw new apiError(502, "The AI provider returned an invalid trip plan")
    }

    if (!isValidPlan(plan, preferences.days)) {
        throw new apiError(502, "The AI provider returned an incomplete trip plan")
    }

    return res
        .status(200)
        .json(new apiResponse(200, plan, "Trip suggestion generated successfully"))
})

export { generateTripPlan }
