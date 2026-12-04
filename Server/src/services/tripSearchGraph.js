import { Annotation, END, START, StateGraph } from "@langchain/langgraph"

const SERPAPI_API = "https://serpapi.com/search.json"
const GEMINI_INTERACTIONS_API = "https://generativelanguage.googleapis.com/v1beta/interactions"

const requestJson = async (url, options = {}, timeoutMs = 25000) => {
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), timeoutMs)
    try {
        const response = await fetch(url, { ...options, signal: controller.signal })
        const body = response.status === 204 ? null : await response.json().catch(() => null)
        return { response, body }
    } finally {
        clearTimeout(timeout)
    }
}

const providerMessage = (provider, status) => {
    if (status === 401 || status === 403) return `${provider} rejected the configured API key.`
    if (status === 429) return `${provider} request limit reached. Try again later.`
    return `${provider} could not return options right now.`
}

const positiveRate = (...values) => {
    for (const value of values) {
        const amount = Number(value)
        if (Number.isFinite(amount) && amount > 0) return amount
    }
    return null
}

const stayNights = (checkIn, checkOut) => {
    const start = Date.parse(`${checkIn}T00:00:00Z`)
    const end = Date.parse(`${checkOut}T00:00:00Z`)
    return Number.isFinite(start) && Number.isFinite(end) && end > start
        ? Math.round((end - start) / 86400000)
        : 1
}

const resolveFlightLocation = async (query, apiKey) => {
    const value = query.trim()
    if (/^[A-Z]{3}$/i.test(value)) return { id: value.toUpperCase(), ids: [value.toUpperCase()], name: value.toUpperCase() }
    if (/^\/[mg]\//.test(value)) return { id: value, ids: [value], name: value }

    const embeddedAirportCode = value.match(/\(([A-Z]{3})\)|\b([A-Z]{3})\s+airport\b/i)
    if (embeddedAirportCode) {
        const code = (embeddedAirportCode[1] || embeddedAirportCode[2]).toUpperCase()
        return { id: code, ids: [code], name: value }
    }

    const queries = [...new Set([
        value,
        value.split(",")[0].trim(),
        value.replace(/\s+(international\s+)?airport$/i, "").trim(),
    ].filter(Boolean))]

    for (const searchQuery of queries) {
        const url = new URL(SERPAPI_API)
        url.searchParams.set("engine", "google_flights_autocomplete")
        url.searchParams.set("api_key", apiKey)
        url.searchParams.set("q", searchQuery)
        url.searchParams.set("hl", "en")
        url.searchParams.set("gl", "in")
        url.searchParams.set("exclude_regions", "true")
        const { response, body } = await requestJson(url)
        const noMatches = /hasn't returned any results|no results/i.test(body?.error || "")
        if (!response.ok && !noMatches) {
            throw new Error(body?.error || providerMessage("SerpApi flight location search", response.status))
        }
        if (body?.error && !noMatches) throw new Error(body.error)

        const suggestions = Array.isArray(body?.suggestions) ? body.suggestions : []
        if (!suggestions.length) continue

        const normalizedQuery = searchQuery.toLowerCase().replace(/[^a-z0-9]/g, "")
        const sameName = suggestions.find((suggestion) =>
            String(suggestion.name || "").toLowerCase().replace(/[^a-z0-9]/g, "") === normalizedQuery
        )
        const suggestion = sameName || suggestions.find((item) => item.type === "city") || suggestions[0]
        const id = suggestion?.id || suggestion?.airports?.[0]?.id
        if (id) {
            const airportIds = (suggestion.airports || []).map((airport) => airport.id).filter(Boolean)
            return { id, ids: [...new Set([id, ...airportIds])], name: suggestion.name || searchQuery }
        }
    }

    return null
}

const normalizeFlight = (offer, index, currency, searchUrl) => {
    const segments = offer.flights || []
    const first = segments[0]
    const last = segments.at(-1)
    return {
        id: offer.booking_token || `${offer.price}-${index}`,
        amount: Number(offer.price),
        currency,
        airline: [...new Set(segments.map((segment) => segment.airline).filter(Boolean))].join(" / ") || "Airline details unavailable",
        flightNumbers: segments.map((segment) => segment.flight_number).filter(Boolean),
        departure: first?.departure_airport?.time || null,
        arrival: last?.arrival_airport?.time || null,
        from: first?.departure_airport?.id || "",
        to: last?.arrival_airport?.id || "",
        legs: [{
            from: first?.departure_airport?.id || "",
            to: last?.arrival_airport?.id || "",
            departure: first?.departure_airport?.time || null,
            arrival: last?.arrival_airport?.time || null,
        }],
        stops: Math.max(0, segments.length - 1),
        duration: Number.isFinite(offer.total_duration) ? `${Math.floor(offer.total_duration / 60)}h ${offer.total_duration % 60}m` : "",
        baggage: (offer.extensions || []).join(" · ") || "Check fare conditions",
        bookingUrl: searchUrl || "",
    }
}

const searchFlights = async (input) => {
    const apiKey = process.env.SERPAPI_API_KEY
    if (!apiKey) return { status: "unavailable", message: "Flight search is not configured. Add SERPAPI_API_KEY to the server environment.", offers: [] }

    try {
        const [origin, destination] = await Promise.all([
            resolveFlightLocation(input.origin, apiKey),
            resolveFlightLocation(input.destination, apiKey),
        ])
        if (!origin || !destination) {
            return { status: "empty", message: "Could not match one of these places to an airport or city for flight search. Try an airport code such as BOM or LHR.", offers: [] }
        }

        const routes = [[origin.id, destination.id]]
        for (const originId of origin.ids || [origin.id]) {
            for (const destinationId of destination.ids || [destination.id]) {
                if (originId !== origin.id || destinationId !== destination.id) routes.push([originId, destinationId])
            }
        }
        let body
        let lastProviderError = ""
        let responseStatus = 200
        let searchedRoute = [origin.id, destination.id]
        let normalized = []
        for (const [departureId, arrivalId] of routes.slice(0, 6)) {
            searchedRoute = [departureId, arrivalId]
            const url = new URL(SERPAPI_API)
            url.searchParams.set("engine", "google_flights")
            url.searchParams.set("api_key", apiKey)
            url.searchParams.set("departure_id", departureId)
            url.searchParams.set("arrival_id", arrivalId)
            url.searchParams.set("outbound_date", input.startDate)
            url.searchParams.set("type", "2")
            url.searchParams.set("adults", String(input.travelers))
            url.searchParams.set("currency", input.currency)
            url.searchParams.set("hl", "en")
            url.searchParams.set("gl", "in")
            const result = await requestJson(url, {}, 60000)
            body = result.body
            responseStatus = result.response.status
            const providerError = body?.error || (!result.response.ok ? providerMessage("SerpApi flight search", responseStatus) : "")
            if (providerError) {
                lastProviderError = providerError
                if ([401, 403, 429].includes(responseStatus)) break
                continue
            }
            const offers = [...(body?.best_flights || []), ...(body?.other_flights || [])]
            normalized = offers
                .map((offer, index) => normalizeFlight(offer, index, input.currency, body.google_flights_url))
                .filter((offer) => Number.isFinite(offer.amount))
                .sort((left, right) => left.amount - right.amount)
                .slice(0, 8)
            if (normalized.length) break
        }
        if (!normalized.length && lastProviderError) {
            return { status: "unavailable", message: lastProviderError, offers: [] }
        }

        return {
            status: normalized.length ? "ready" : "empty",
            message: normalized.length
                ? "One-way flight options sorted by displayed fare. Confirm the final price with the booking provider."
                : `No one-way flight offers were returned for ${searchedRoute[0]} to ${searchedRoute[1]} on ${input.startDate}. Try another departure date.`,
            route: { origin: origin.name, originCode: searchedRoute[0], destination: destination.name, destinationCode: searchedRoute[1] },
            offers: normalized,
        }
    } catch (error) {
        return { status: "unavailable", message: error.name === "AbortError" ? "Flight search timed out. Try again." : (error.message || "SerpApi could not return flight options."), offers: [] }
    }
}

const searchHotels = async (input) => {
    const apiKey = process.env.SERPAPI_API_KEY
    if (!apiKey) return { status: "unavailable", message: "Hotel search is not configured. Add SERPAPI_API_KEY to the server environment.", hotels: [] }

    try {
        const url = new URL(SERPAPI_API)
        url.searchParams.set("engine", "google_hotels")
        url.searchParams.set("api_key", apiKey)
        url.searchParams.set("q", input.destination)
        url.searchParams.set("check_in_date", input.startDate)
        url.searchParams.set("check_out_date", input.endDate)
        url.searchParams.set("adults", String(input.travelers))
        url.searchParams.set("children", "0")
        url.searchParams.set("currency", input.currency)
        url.searchParams.set("hl", "en")
        url.searchParams.set("sort_by", "3")
        url.searchParams.set("gl", "in")
        url.searchParams.set("geo_search", "true")
        const { response, body } = await requestJson(url, {}, 30000)
        if (!response.ok || body?.error) return { status: "unavailable", message: providerMessage("SerpApi hotel search", response.status), hotels: [] }

        const properties = Array.isArray(body?.properties) ? body.properties : []
        const nights = stayNights(input.startDate, input.endDate)
        const responseCurrency = body?.search_parameters?.currency || input.currency
        const normalizedHotels = properties.map((property, index) => {
            const total = positiveRate(
                property.total_rate?.extracted_after_taxes_fees,
                property.total_rate?.extracted_lowest,
                property.total_rate?.extracted_display_price,
            )
            const nightly = positiveRate(
                property.rate_per_night?.extracted_after_taxes_fees,
                property.rate_per_night?.extracted_lowest,
                property.rate_per_night?.extracted_display_price,
            )
            const amount = total ?? (nightly ? nightly * nights : null)
            if (!amount) return null
            return {
                id: property.property_token || `${property.name || "stay"}-${index}`,
                hotelId: property.property_token || "",
                name: property.name || "Accommodation",
                room: property.type || property.hotel_class || "Stay",
                amount,
                currency: responseCurrency,
                rating: property.overall_rating || property.rating || property.extracted_hotel_class || null,
                address: property.address || "",
                image: property.images?.[0]?.thumbnail || property.thumbnail || "",
                cancellation: property.prices?.[0]?.source ? `Rates via ${property.prices[0].source}; verify cancellation terms` : "Check cancellation terms with the booking provider",
                priceType: total ? "total stay" : "estimated total",
                bookingUrl: property.prices?.[0]?.link || property.link || "",
            }
        }).filter(Boolean)
        // Extremely low INR per-night quotes are commonly incomplete or stale provider rates.
        // Don't rank them as valid accommodation prices without a bookable quote to support them.
        const hotels = normalizedHotels
            .filter((hotel) => hotel.currency !== "INR" || hotel.amount / nights >= 100)
            .sort((left, right) => left.amount - right.amount)
            .slice(0, 10)
        const filteredSuspiciousRates = normalizedHotels.length - hotels.length
        return {
            status: hotels.length ? "ready" : "empty",
            message: hotels.length
                ? `Accommodation options sorted by stay price${filteredSuspiciousRates ? `; ${filteredSuspiciousRates} implausibly low rate${filteredSuspiciousRates === 1 ? " was" : "s were"} hidden` : ""}. Confirm the final rate and terms with the booking provider.`
                : (filteredSuspiciousRates ? "Only implausibly low accommodation rates were returned. Try another destination or dates." : "No priced stays were returned for these dates."),
            hotels,
        }
    } catch (error) {
        return { status: "unavailable", message: error.name === "AbortError" ? "Hotel search timed out. Try again." : (error.message || "SerpApi could not return stays."), hotels: [] }
    }
}

const searchTransit = async (input) => {
    const apiKey = process.env.GEMINI_API_KEY
    if (!apiKey) return {
        status: "unavailable",
        message: "No flights were found. Add GEMINI_API_KEY to enable the train and bus web-search fallback.",
        summary: "",
        sources: [],
    }

    const model = process.env.GEMINI_TRANSIT_MODEL || "gemini-4-hydrogen"
    const prompt = `Search the web for real one-way train and bus travel options for this trip: origin ${input.origin}; destination ${input.destination}; depart ${input.startDate}; travelers ${input.travelers}. Find up to five useful options, prioritizing the lowest published fare when a fare is shown. Do not invent operators, routes, schedules, durations, prices, or availability. If you cannot verify a price or date-specific service, say so clearly. Summarize each option as a short bullet with mode, operator, route, timing or duration when available, and fare/currency when available. Include source URLs in the answer where possible. If you find no credible results, say that no verified train or bus options were found.`

    try {
        const { response, body } = await requestJson(GEMINI_INTERACTIONS_API, {
            method: "POST",
            headers: {
                "x-goog-api-key": apiKey,
                "Api-Revision": "2026-05-20",
                "Content-Type": "application/json",
            },
            body: JSON.stringify({
                model,
                input: `${prompt}\n\nYou are a travel research assistant. Use Google Search for current transport information. Clearly distinguish verified facts from missing details. Never make up live schedules or fares.`,
                tools: [{ type: "google_search" }],
            }),
        }, 35000)
        if (!response.ok) return { status: "unavailable", message: providerMessage("Gemini web search", response.status), summary: "", sources: [] }

        const outputBlocks = (body?.steps || [])
            .filter((step) => step.type === "model_output")
            .flatMap((step) => step.content || [])
            .filter((block) => block.type === "text")
        const summary = outputBlocks.map((block) => block.text).filter(Boolean).join("\n")
        const annotations = outputBlocks.flatMap((block) => block.annotations || [])
        const sources = annotations.filter((annotation) => annotation.type === "url_citation").map((annotation) => ({
            title: annotation.title || annotation.url || "Source",
            url: annotation.url || "",
        })).filter((source) => source.url).filter((source, index, all) => all.findIndex((candidateSource) => candidateSource.url === source.url) === index).slice(0, 8)
        const suggestions = (body?.steps || [])
            .filter((step) => step.type === "google_search_result")
            .flatMap((step) => step.result || [])
            .map((result) => result.search_suggestions)
            .filter((suggestion) => typeof suggestion === "string" && suggestion.trim())
            .slice(0, 5)
        const bulletOptions = summary.split(/\r?\n/)
            .filter((line) => /^\s*(?:[-*•]|\d+[.)])\s+/.test(line))
            .map((line) => line.replace(/^\s*(?:[-*•]|\d+[.)])\s+/, "").replace(/^\*\*(.*?)\*\*:?\s*/, "$1: ").trim())
            .filter(Boolean)
            .slice(0, 8)
        const lineOptions = summary.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^(train|bus)\b/i.test(line)).slice(0, 8)
        const options = bulletOptions.length ? bulletOptions : (lineOptions.length ? lineOptions : (summary ? [summary] : []))

        return {
            status: summary ? "ready" : "empty",
            message: summary ? "Train and bus alternatives found with web search. Confirm prices and schedules with the operator." : "No verified train or bus options were found.",
            summary,
            options,
            sources,
            suggestions,
        }
    } catch (error) {
        return { status: "unavailable", message: error.name === "AbortError" ? "Train and bus web search timed out. Try again." : "Train and bus web search is unavailable right now.", summary: "", sources: [] }
    }
}

const SearchGraphState = Annotation.Root({
    input: Annotation(),
    flights: Annotation(),
    hotels: Annotation(),
    transit: Annotation(),
    results: Annotation(),
})

const graph = new StateGraph(SearchGraphState)
    .addNode("flightSearch", async (state) => ({ flights: await searchFlights(state.input) }))
    .addNode("hotelSearch", async (state) => ({ hotels: await searchHotels(state.input) }))
    .addNode("flightComplete", async () => ({}))
    .addNode("transitFallback", async (state) => ({ transit: await searchTransit(state.input) }))
    .addNode("hotelComplete", async () => ({}))
    .addNode("assembleResults", async (state) => ({
        results: {
            flights: state.flights,
            transit: state.transit,
            hotels: state.hotels,
            checkedAt: new Date().toISOString(),
        },
    }))
    .addEdge(START, "flightSearch")
    .addEdge(START, "hotelSearch")
    .addConditionalEdges("flightSearch", (state) => state.flights?.status !== "ready" ? "transitFallback" : "flightComplete", {
        transitFallback: "transitFallback",
        flightComplete: "flightComplete",
    })
    .addEdge("transitFallback", "assembleResults")
    .addEdge("flightComplete", "assembleResults")
    .addEdge("hotelSearch", "hotelComplete")
    .addEdge("hotelComplete", "assembleResults")
    .addEdge("assembleResults", END)
    .compile()

export const runTripSearchGraph = async (input) => {
    const result = await graph.invoke({ input })
    return result.results
}
