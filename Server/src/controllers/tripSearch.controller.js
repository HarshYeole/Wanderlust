import asyncHandler from "../utils/asyncHandler.js"
import apiError from "../utils/apiError.js"
import apiResponse from "../utils/apiResponse.js"
import { runTripSearchGraph } from "../services/tripSearchGraph.js"

const isDate = (value) =>
    typeof value === "string" &&
    /^\d{4}-\d{2}-\d{2}$/.test(value) &&
    !Number.isNaN(Date.parse(`${value}T00:00:00.000Z`)) &&
    new Date(`${value}T00:00:00.000Z`).toISOString().slice(0, 10) === value

const searchTripOptions = asyncHandler(async (req, res) => {
    const body = req.body || {}
    const destination = typeof body.destination === "string" ? body.destination.trim() : ""
    const origin = typeof body.origin === "string" ? body.origin.trim() : ""
    const startDate = body.start_date
    const endDate = body.end_date
    const travelers = Number(body.travelers || 1)
    const currency = typeof body.currency === "string" ? body.currency.trim().toUpperCase() : ""

    if (!origin || origin.length > 160) throw new apiError(400, "Enter a valid starting city or airport.")
    if (!destination || destination.length > 160) throw new apiError(400, "A destination is required to search travel options.")
    if (!isDate(startDate) || !isDate(endDate) || endDate <= startDate) {
        throw new apiError(400, "Choose a valid start date and a later end date to search travel and stays.")
    }
    if (!Number.isInteger(travelers) || travelers < 1 || travelers > 9) {
        throw new apiError(400, "Choose between 1 and 9 adult travelers.")
    }
    if (!/^[A-Z]{3}$/.test(currency)) {
        throw new apiError(400, "Enter a valid three-letter currency code, such as INR or USD.")
    }

    const results = await runTripSearchGraph({
        origin,
        destination,
        startDate,
        endDate,
        travelers,
        currency,
    })

    return res.status(200).json(new apiResponse(200, results, "Travel options searched successfully"))
})

export { searchTripOptions }
