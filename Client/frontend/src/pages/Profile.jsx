import {
  CalendarDays,
  BookOpen,
  Check,
  Compass,
  Heart,
  MapPin,
  Pencil,
  Plane,
  Plus,
  Save,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import toast from "react-hot-toast";
import api from "../services/api";

const getImage = (images) => {
  if (Array.isArray(images)) return images[0];
  if (typeof images === "string") {
    try {
      const parsed = JSON.parse(images);
      return Array.isArray(parsed) ? parsed[0] : images;
    } catch {
      return images;
    }
  }
  return "https://images.unsplash.com/photo-1500534623283-312aade485b7?auto=format&fit=crop&w=900&q=85";
};

const isCompleted = (trip) => {
  const status = String(trip.status || "").toLowerCase();
  return (
    ["completed", "complete", "done", "finished"].includes(status) ||
    (trip.end_date && new Date(trip.end_date) < new Date())
  );
};

const getDefaultGuestNationality = () => {
  try {
    return new Intl.Locale(navigator.language).region || "US";
  } catch {
    return "US";
  }
};

const getDefaultCurrency = () => {
  const region = getDefaultGuestNationality();
  return ({ IN: "INR", GB: "GBP", JP: "JPY", CA: "CAD", AU: "AUD", CH: "CHF" })[region]
    || (["AT", "BE", "CY", "DE", "ES", "FI", "FR", "GR", "IE", "IT", "LU", "NL", "PT"].includes(region) ? "EUR" : "USD");
};

const formatTravelPrice = (amount, currency) => {
  if (!Number.isFinite(Number(amount))) return "Price unavailable";
  try {
    return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount));
  } catch {
    return `${currency} ${Number(amount).toFixed(2)}`;
  }
};

const getTripContent = (description) => {
  if (!description) return {};
  if (typeof description === "object") return description;
  try {
    const parsed = JSON.parse(description);
    return parsed && typeof parsed === "object" ? parsed : { notes: description };
  } catch {
    // Older trips store their description as plain text.
  }
  return { notes: description };
};

const getTripDescription = (description) => {
  const content = getTripContent(description);
  return content.notes || content.itinerary || "";
};

const Profile = () => {
  const navigate = useNavigate();
  const [user, setUser] = useState(null);
  const [profile, setProfile] = useState(null);
  const [completedTrips, setCompletedTrips] = useState([]);
  const [plannedTrips, setPlannedTrips] = useState([]);
  const [favorites, setFavorites] = useState([]);
  const [sharedPosts, setSharedPosts] = useState(0);
  const [socialStats, setSocialStats] = useState({
    pending_invites: 0,
  });
  const [invitations, setInvitations] = useState([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isEditing, setIsEditing] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [profileImage, setProfileImage] = useState(null);
  const [placeSuggestions, setPlaceSuggestions] = useState([]);
  const [isSearchingPlaces, setIsSearchingPlaces] = useState(false);
  const [placeSearchError, setPlaceSearchError] = useState("");
  const [selectedDestination, setSelectedDestination] = useState(null);
  const [form, setForm] = useState({
    fullName: "",
    email: "",
    bio: "",
    city: "",
    country: "",
  });
  const [isPlanning, setIsPlanning] = useState(false);
  const [isCreatingTrip, setIsCreatingTrip] = useState(false);
  const [isGeneratingPlan, setIsGeneratingPlan] = useState(false);
  const [aiPlan, setAiPlan] = useState(null);
  const [isSearchingOptions, setIsSearchingOptions] = useState(false);
  const [travelOptions, setTravelOptions] = useState(null);
  const [selectedFlightId, setSelectedFlightId] = useState(null);
  const [selectedHotelId, setSelectedHotelId] = useState(null);
  const [selectedTransitOptions, setSelectedTransitOptions] = useState([]);
  const [tripForm, setTripForm] = useState({
    destination: "",
    origin: "",
    days: "",
    start_date: "",
    end_date: "",
    budget: "",
    description: "",
    itinerary: "",
    travelStyle: "balanced",
    travelers: "1",
    currency: getDefaultCurrency(),
  });

  useEffect(() => {
    const loadAccount = async () => {
      try {
        const responses = await Promise.all([
          api.get("/users/me"),
          api
            .get("/profile/getProfile")
            .catch(() => ({ data: { data: null } })),
          api.get("/trips/getAllTrips").catch(() => ({ data: { data: [] } })),
          api
            .get("/favorites/getAllFavorites")
            .catch(() => ({ data: { data: [] } })),
          api
            .get("/trip-invitations/social-stats")
            .catch(() => ({ data: { data: {} } })),
          api
            .get("/trip-invitations/my-invitations")
            .catch(() => ({ data: { data: [] } })),
          api.get("/gallery").catch(() => ({ data: { data: [] } })),
        ]);
        setUser(responses[0].data.data);
        setProfile(responses[1].data.data);
        const accountTrips = responses[2].data.data || [];
        setCompletedTrips(accountTrips.filter(isCompleted));
        setPlannedTrips(accountTrips.filter((trip) => !isCompleted(trip)));
        setFavorites(responses[3].data.data || []);
        setSharedPosts(
          (responses[6].data.data || []).filter((entry) => entry.is_public).length,
        );
        setSocialStats((currentStats) => ({
          ...currentStats,
          ...(responses[4].data.data || {}),
        }));
        setInvitations(responses[5].data.data || []);
      } finally {
        setIsLoading(false);
      }
    };

    loadAccount();
  }, []);

  useEffect(() => {
    const search = tripForm.destination.trim();
    setPlaceSuggestions([]);
    setPlaceSearchError("");
    if (search.length < 2 || selectedDestination?.label === search) {
      setIsSearchingPlaces(false);
      return undefined;
    }

    const controller = new AbortController();
    const timeout = setTimeout(async () => {
      setIsSearchingPlaces(true);
      try {
        const params = new URLSearchParams({
          name: search,
          count: "20",
          language: "en",
          format: "json",
        });
        const response = await fetch(`https://geocoding-api.open-meteo.com/v1/search?${params}`, {
          signal: controller.signal,
        });
        if (!response.ok) throw new Error("Location search failed");
        const result = await response.json();
        const suggestions = (result.results || [])
          .map((place) => {
            const region = [place.admin1, place.admin2]
              .filter((value, index, values) => value && values.indexOf(value) === index)
              .join(", ");
            return {
              id: place.id,
              name: place.name,
              country: place.country || "",
              label: [place.name, region, place.country].filter(Boolean).join(", "),
            };
          })
          .filter((place) => place.name.toLowerCase().startsWith(search.toLowerCase()))
          .slice(0, 8);
        setPlaceSuggestions(suggestions);
      } catch (error) {
        if (error.name !== "AbortError") {
          setPlaceSearchError("Place suggestions are unavailable right now. You can still enter any destination.");
        }
      } finally {
        if (!controller.signal.aborted) setIsSearchingPlaces(false);
      }
    }, 300);

    return () => {
      clearTimeout(timeout);
      controller.abort();
    };
  }, [tripForm.destination, selectedDestination]);

  const openEditor = () => {
    setForm({
      fullName: user?.full_name || "",
      email: user?.email || "",
      bio: profile?.bio || "",
      city: profile?.city || "",
      country: profile?.country || "",
    });
    setProfileImage(null);
    setIsEditing(true);
  };

  const updateField = (field) => (event) =>
    setForm({ ...form, [field]: event.target.value });
  const respondToInvitation = async (invitationId, action) => {
    try {
      await api.put(`/trip-invitations/${action}Invitation/${invitationId}`);
      setInvitations((currentInvitations) =>
        currentInvitations.filter(
          (invitation) => invitation.id !== invitationId,
        ),
      );
      setSocialStats((currentStats) => ({
        ...currentStats,
        pending_invites: Math.max(
          0,
          Number(currentStats.pending_invites || 0) - 1,
        ),
      }));
      toast.success(
        action === "accept" ? "Invitation accepted" : "Invitation declined",
      );
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Unable to respond to invitation",
      );
    }
  };
  const updateTripField = (field) => (event) => {
    setAiPlan(null);
    setTravelOptions(null);
    setTripForm({ ...tripForm, [field]: event.target.value });
  };
  const updateSearchField = (field) => (event) => {
    setTravelOptions(null);
    setSelectedFlightId(null);
    setSelectedHotelId(null);
    setSelectedTransitOptions([]);
    setTripForm((current) => ({ ...current, [field]: event.target.value }));
  };
  const updateDestinationSearch = (event) => {
    const value = event.target.value;
    setAiPlan(null);
    setTravelOptions(null);
    setSelectedDestination(null);
    setTripForm((current) => ({ ...current, destination: value }));
  };

  const updateTripDates = (field, value) => {
    setAiPlan(null);
    setTravelOptions(null);
    const nextTrip = { ...tripForm, [field]: value };
    if (nextTrip.start_date && nextTrip.end_date) {
      const days = Math.max(
        1,
        Math.ceil(
          (new Date(nextTrip.end_date) - new Date(nextTrip.start_date)) /
            86400000,
        ),
      );
      nextTrip.days = days;
    }
    setTripForm(nextTrip);
  };

  const createTrip = async (event) => {
    event.preventDefault();
    const destinationTitle = selectedDestination?.label === tripForm.destination
      ? selectedDestination.label
      : tripForm.destination.trim();
    if (!destinationTitle) return toast.error("Enter a destination first.");
    if (!tripForm.start_date || !tripForm.end_date)
      return toast.error("Choose your travel dates.");
    setIsCreatingTrip(true);
    try {
      const { data } = await api.post("/trips/createTrip", {
        title: destinationTitle,
        description: JSON.stringify({
          notes: tripForm.description.trim(),
          itinerary: tripForm.itinerary.trim(),
        }),
        start_date: tripForm.start_date,
        end_date: tripForm.end_date,
        budget: tripForm.budget || null,
        status: "planned",
      });
      if (isCompleted(data.data))
        setCompletedTrips((currentTrips) => [data.data, ...currentTrips]);
      else setPlannedTrips((currentTrips) => [data.data, ...currentTrips]);
      setIsPlanning(false);
      setAiPlan(null);
      setTripForm({
        destination: "",
        origin: "",
        days: "",
        start_date: "",
        end_date: "",
        budget: "",
        description: "",
        itinerary: "",
        travelStyle: "balanced",
        travelers: "1",
        currency: getDefaultCurrency(),
      });
      setSelectedDestination(null);
      setPlaceSuggestions([]);
      toast.success("Trip planned successfully");
      navigate(`/trips/${data.data.id}/itinerary`);
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Unable to create your trip",
      );
    } finally {
      setIsCreatingTrip(false);
    }
  };

  const generateAiPlan = async () => {
    if (!tripForm.origin.trim() || !tripForm.destination.trim()) {
      toast.error("Enter both a starting point and destination to generate an itinerary.");
      return;
    }

    const daysFromDates =
      tripForm.start_date && tripForm.end_date
        ? Math.max(
            1,
            Math.ceil(
              (new Date(tripForm.end_date) - new Date(tripForm.start_date)) /
                86400000,
            ),
          )
        : null;
    const days = Number(tripForm.days || daysFromDates || 5);
    if (!Number.isInteger(days) || days < 1 || days > 30) {
      toast.error("Choose a trip length between 1 and 30 days.");
      return;
    }

    setIsGeneratingPlan(true);
    try {
      const { data } = await api.post("/trips/planWithAI", {
        destination: tripForm.destination.trim(),
        days,
        start_date: tripForm.start_date || null,
        end_date: tripForm.end_date || null,
        budget: tripForm.budget || null,
        interests: tripForm.description.trim(),
        travelStyle: tripForm.travelStyle,
      });
      setAiPlan(data.data);
      setTravelOptions(null);
      setSelectedFlightId(null);
      setSelectedHotelId(null);
      setSelectedTransitOptions([]);
      setTripForm((current) => ({
        ...current,
        destination: data.data.destination,
        days: String(data.data.itinerary.length || days),
        itinerary: data.data.itinerary
          .map(
            (day) =>
              `Day ${day.day}: ${day.title}\n${day.activities
                .map((activity) => `- ${activity}`)
                .join("\n")}`,
          )
          .join("\n\n"),
      }));
      setSelectedDestination(null);
      toast.success("Your trip suggestion is ready");
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Unable to generate a trip suggestion",
      );
    } finally {
      setIsGeneratingPlan(false);
    }
  };

  const searchTravelAndStayOptions = async () => {
    if (!aiPlan?.destination) return toast.error("Generate a trip suggestion first.");
    if (!tripForm.origin.trim()) return toast.error("Enter your starting city or airport.");
    if (!tripForm.start_date || !tripForm.end_date || tripForm.end_date <= tripForm.start_date) {
      return toast.error("Choose a start date and a later end date first.");
    }

    setIsSearchingOptions(true);
    setTravelOptions(null);
    setSelectedFlightId(null);
    setSelectedHotelId(null);
    setSelectedTransitOptions([]);
    try {
      const { data } = await api.post("/trips/searchOptions", {
        origin: tripForm.origin.trim(),
        destination: aiPlan.destination,
        start_date: tripForm.start_date,
        end_date: tripForm.end_date,
        travelers: Number(tripForm.travelers || 1),
        currency: tripForm.currency,
      });
      setTravelOptions(data.data);
      toast.success("Travel and stay options are ready");
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to search travel and stay options");
    } finally {
      setIsSearchingOptions(false);
    }
  };

  const saveAiPlan = async () => {
    if (!aiPlan) return;

    const selectedFlight = travelOptions?.flights?.offers?.find((offer) => offer.id === selectedFlightId);
    const selectedHotel = travelOptions?.hotels?.hotels?.find((hotel) => hotel.id === selectedHotelId);
    const selectedDetails = [
      selectedFlight
        ? `Selected flight: ${selectedFlight.airline}, ${selectedFlight.from} to ${selectedFlight.to}, ${formatTravelPrice(selectedFlight.amount, selectedFlight.currency)}.`
        : "",
      selectedHotel
        ? `Selected stay: ${selectedHotel.name} (${selectedHotel.room}), ${formatTravelPrice(selectedHotel.amount, selectedHotel.currency)} for the stay.`
        : "",
      selectedTransitOptions.length
        ? `Saved train/bus searches: ${selectedTransitOptions.join("; ")}. Open the saved Google links to check current services and fares.`
        : "",
    ].filter(Boolean);

    const notes = [
      aiPlan.overview,
      aiPlan.suggestedSpots.length > 0
        ? `Recommended places:\n${aiPlan.suggestedSpots
            .map((spot) => `- ${spot.name}: ${spot.reason}`)
            .join("\n")}`
        : "",
      aiPlan.practicalNotes.length > 0
        ? `Practical notes:\n${aiPlan.practicalNotes.map((note) => `- ${note}`).join("\n")}`
        : "",
      aiPlan.budgetGuidance ? `Budget guidance: ${aiPlan.budgetGuidance}` : "",
      tripForm.description.trim()
        ? `Your preferences: ${tripForm.description.trim()}`
        : "",
      selectedDetails.length ? `Your travel and stay selections:\n${selectedDetails.join("\n")}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");

    setIsCreatingTrip(true);
    try {
      const { data } = await api.post("/trips/createTrip", {
        title: aiPlan.destination,
        description: JSON.stringify({
          notes,
          itinerary: tripForm.itinerary.trim(),
          source: "ai",
          travelSelections: {
            flight: selectedFlight ? {
              airline: selectedFlight.airline,
              from: selectedFlight.from,
              to: selectedFlight.to,
              amount: selectedFlight.amount,
              currency: selectedFlight.currency,
              departure: selectedFlight.departure,
              arrival: selectedFlight.arrival,
              bookingUrl: selectedFlight.bookingUrl,
            } : null,
            hotel: selectedHotel ? {
              name: selectedHotel.name,
              room: selectedHotel.room,
              amount: selectedHotel.amount,
              currency: selectedHotel.currency,
              priceType: selectedHotel.priceType,
              address: selectedHotel.address,
              bookingUrl: selectedHotel.bookingUrl,
            } : null,
            transit: selectedTransitOptions.length ? {
              options: selectedTransitOptions,
              summary: selectedTransitOptions.join("\n"),
              sources: travelOptions.transit.sources || [],
            } : null,
          },
        }),
        start_date: tripForm.start_date || null,
        end_date: tripForm.end_date || null,
        budget: tripForm.budget || null,
        status: "planned",
      });
      setPlannedTrips((currentTrips) => [data.data, ...currentTrips]);
      setIsPlanning(false);
      setAiPlan(null);
      setTripForm({
        destination: "",
        origin: "",
        days: "",
        start_date: "",
        end_date: "",
        budget: "",
        description: "",
        itinerary: "",
        travelStyle: "balanced",
        travelers: "1",
        currency: getDefaultCurrency(),
      });
      setSelectedDestination(null);
      setPlaceSuggestions([]);
      toast.success("AI trip suggestion saved to My trips");
    } catch (error) {
      toast.error(error.response?.data?.message || "Unable to save this trip");
    } finally {
      setIsCreatingTrip(false);
    }
  };

  const saveProfile = async (event) => {
    event.preventDefault();
    setIsSaving(true);
    try {
      const [{ data: userResponse }, { data: profileResponse }] =
        await Promise.all([
          api.put("/users/me", { fullName: form.fullName, email: form.email }),
          profile
            ? api.put(
                "/profile/updateProfile",
                (() => {
                  const profileForm = new FormData();
                  Object.entries(form).forEach(([key, value]) =>
                    profileForm.append(key, value),
                  );
                  if (profileImage)
                    profileForm.append("profileImage", profileImage);
                  return profileForm;
                })(),
              )
            : api.post(
                "/profile/createProfile",
                (() => {
                  const profileForm = new FormData();
                  Object.entries(form).forEach(([key, value]) =>
                    profileForm.append(key, value),
                  );
                  if (profileImage)
                    profileForm.append("profileImage", profileImage);
                  return profileForm;
                })(),
              ),
        ]);
      setUser(userResponse.data);
      setProfile(profileResponse.data);
      setIsEditing(false);
      toast.success("Profile updated successfully");
    } catch (error) {
      toast.error(
        error.response?.data?.message || "Unable to update your profile",
      );
    } finally {
      setIsSaving(false);
    }
  };

  const displayName = user?.full_name || "Your profile";
  const initials = displayName
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
  const location =
    [profile?.city, profile?.country].filter(Boolean).join(", ") ||
    "Location not added";

  return (
    <section className="page-shell py-10 sm:py-14">
      <div className="rounded-2xl border border-emerald-200 bg-[#dcebe1] p-5 shadow-sm sm:p-8">
        <div className="flex flex-col gap-6 sm:flex-row sm:items-center">
          <div className="grid h-20 w-20 shrink-0 place-items-center overflow-hidden rounded-full border-4 border-white bg-emerald-800 text-2xl font-bold text-white shadow-sm sm:h-24 sm:w-24">
            {profile?.profile_picture ? (
              <img
                src={profile.profile_picture}
                alt={displayName}
                className="h-full w-full rounded-full object-cover"
              />
            ) : (
              initials
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-800">
              My account
            </p>
            <h1 className="mt-2 break-words font-display text-4xl text-slate-900 sm:text-5xl">
              {displayName}
            </h1>
            <p className="mt-2 flex items-center gap-2 text-sm text-slate-600">
              <MapPin size={16} className="shrink-0 text-emerald-700" />
              <span className="break-words">{location}</span>
            </p>
          </div>
          <div className="flex w-full flex-wrap gap-3 sm:w-auto sm:shrink-0">
            <button
              type="button"
              onClick={openEditor}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full border border-emerald-800/20 bg-white px-4 py-2.5 text-sm font-bold text-emerald-900 transition hover:bg-emerald-50 sm:flex-none"
            >
              <Pencil size={16} /> Edit profile
            </button>
            <button
              type="button"
              onClick={() => setIsPlanning(true)}
              className="inline-flex min-h-11 flex-1 items-center justify-center gap-2 rounded-full bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-900 sm:flex-none"
            >
              <Plus size={18} /> Plan a trip
            </button>
          </div>
        </div>
      </div>

      <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <article className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
          <Plane className="text-emerald-700" size={21} />
          <p className="mt-4 font-display text-3xl text-slate-900">
            {completedTrips.length}
          </p>
          <p className="mt-1 text-sm text-slate-500">Completed trips</p>
        </article>
        <article className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
          <Heart className="text-rose-600" size={21} />
          <p className="mt-4 font-display text-3xl text-slate-900">
            {favorites.length}
          </p>
          <p className="mt-1 text-sm text-slate-500">Favorite destinations</p>
        </article>
        <article className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
          <Users className="text-amber-700" size={21} />
          <p className="mt-4 font-display text-3xl text-slate-900">
            {socialStats.pending_invites || 0}
          </p>
          <p className="mt-1 text-sm text-slate-500">Friend invites</p>
        </article>
        <article className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5">
          <BookOpen className="text-sky-700" size={21} />
          <p className="mt-4 font-display text-3xl text-slate-900">
            {sharedPosts}
          </p>
          <p className="mt-1 text-sm text-slate-500">Public travel posts</p>
        </article>
      </div>

      <section className="mt-8 flex flex-col justify-between gap-6 rounded-2xl border border-emerald-200 bg-[#e2eee5] p-6 sm:flex-row sm:items-center sm:p-8">
        <div className="max-w-xl">
          <p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-800">
            Traveler inspiration
          </p>
          <h2 className="mt-2 font-display text-3xl text-slate-900">
            The next trip starts with someone else's notes.
          </h2>
          <p className="mt-2 text-sm leading-6 text-slate-600">
            Find practical advice from people who've been there, or share what you learned on your own travels.
          </p>
        </div>
        <div className="flex flex-wrap gap-3">
          <Link to="/destinations" className="inline-flex min-h-11 items-center gap-2 rounded-full bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white transition hover:bg-emerald-900">
            <Compass size={16} /> Explore trip advice
          </Link>
          <Link to="/gallery" className="inline-flex min-h-11 items-center gap-2 rounded-full border border-emerald-800/20 bg-white px-4 py-2.5 text-sm font-bold text-emerald-900 transition hover:bg-emerald-50">
            <BookOpen size={16} /> Share an experience
          </Link>
        </div>
      </section>

      <section className="mt-8 rounded-2xl bg-white p-6 shadow-sm ring-1 ring-slate-900/5">
        <div>
          <p className="text-xs font-bold uppercase tracking-[.18em] text-amber-700">
            Incoming requests
          </p>
          <h2 className="mt-2 font-display text-3xl text-slate-900">
            Trip invitations
          </h2>
        </div>
        {invitations.length === 0 ? (
          <p className="mt-5 text-sm text-slate-500">
            No pending trip invitations.
          </p>
        ) : (
          <div className="mt-5 space-y-3">
            {invitations.map((invitation) => (
              <article
                key={invitation.id}
                className="flex flex-wrap items-center justify-between gap-4 rounded-2xl bg-amber-50 p-4"
              >
                <div>
                  <p className="font-bold text-slate-800">
                    {invitation.sender_name} invited you to {invitation.title}
                  </p>
                  <p className="mt-1 text-sm text-slate-500">
                    {invitation.start_date
                      ? new Date(invitation.start_date).toLocaleDateString()
                      : "Date to be decided"}{" "}
                    -{" "}
                    {invitation.end_date
                      ? new Date(invitation.end_date).toLocaleDateString()
                      : ""}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => respondToInvitation(invitation.id, "accept")}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                  >
                    <Check size={14} /> Accept
                  </button>
                  <button
                    type="button"
                    onClick={() => respondToInvitation(invitation.id, "reject")}
                    className="rounded-full bg-white px-3 py-2 text-xs font-bold text-slate-600 hover:bg-slate-100"
                  >
                    Decline
                  </button>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="mt-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-700">
              Your upcoming plans
            </p>
            <h2 className="mt-2 font-display text-4xl text-slate-900">
              My trips
            </h2>
          </div>
          <Link
            to="/trips"
            className="text-sm font-bold text-emerald-800 hover:text-emerald-950"
          >
            View all trips
          </Link>
        </div>
        {isLoading ? (
          <p className="mt-6 text-sm text-slate-500">Loading your trips...</p>
        ) : plannedTrips.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center">
            <p className="text-sm text-slate-600">
              You do not have any upcoming trips yet.
            </p>
            <button
              type="button"
              onClick={() => setIsPlanning(true)}
              className="mt-4 inline-flex items-center gap-2 rounded-full bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white hover:bg-emerald-900"
            >
              <Sparkles size={16} /> Get an AI trip suggestion
            </button>
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {plannedTrips.map((trip) => {
              let isAiSuggested = false;
              try {
                const content = typeof trip.description === "string"
                  ? JSON.parse(trip.description)
                  : trip.description;
                isAiSuggested = content?.source === "ai";
              } catch {
                isAiSuggested = false;
              }
              const travelSelections = getTripContent(trip.description).travelSelections;
              return (
                <article
                  key={trip.id}
                  className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5"
                >
                  <div className="flex items-start justify-between gap-3">
                    <span className="rounded-full bg-amber-100 px-3 py-1 text-xs font-bold uppercase text-amber-800">
                      {trip.status || "planned"}
                    </span>
                    {isAiSuggested && (
                      <span className="inline-flex items-center gap-1 rounded-full bg-violet-50 px-2.5 py-1 text-xs font-bold text-violet-800">
                        <Sparkles size={13} /> AI suggested
                      </span>
                    )}
                  </div>
                  <h3 className="mt-4 font-display text-2xl text-slate-900">
                    {trip.title}
                  </h3>
                  <p className="mt-2 line-clamp-3 text-sm leading-6 text-slate-500">
                    {getTripDescription(trip.description) || "No notes added yet."}
                  </p>
                  {(travelSelections?.flight || travelSelections?.hotel) && (
                    <div className="mt-4 space-y-2 rounded-xl bg-emerald-50 p-3 text-xs text-emerald-950">
                      <p className="font-bold uppercase tracking-wide text-emerald-800">Selected travel</p>
                      {travelSelections.flight && <p>One-way flight: {travelSelections.flight.airline}, {travelSelections.flight.from} to {travelSelections.flight.to} · {formatTravelPrice(travelSelections.flight.amount, travelSelections.flight.currency)}</p>}
                      {travelSelections.hotel && <p>Stay: {travelSelections.hotel.name} · {formatTravelPrice(travelSelections.hotel.amount, travelSelections.hotel.currency)} {travelSelections.hotel.priceType === "nightly rate" ? "per night" : "for the stay"}</p>}
                      {travelSelections.transit && <p className="whitespace-pre-line">Train/bus: {travelSelections.transit.summary}</p>}
                    </div>
                  )}
                  {(trip.start_date || trip.end_date) && (
                    <p className="mt-4 flex items-center gap-2 text-xs text-slate-500">
                      <CalendarDays size={14} className="text-emerald-700" />
                      {trip.start_date
                        ? new Date(trip.start_date).toLocaleDateString()
                        : "Date not set"}{" "}
                      -{" "}
                      {trip.end_date
                        ? new Date(trip.end_date).toLocaleDateString()
                        : "Date not set"}
                    </p>
                  )}
                  <Link
                    to={`/trips/${trip.id}/itinerary`}
                    className="mt-5 inline-flex items-center gap-2 rounded-full bg-emerald-50 px-4 py-2 text-xs font-bold text-emerald-800 hover:bg-emerald-100"
                  >
                    Edit itinerary
                  </Link>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <section className="mt-10">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-700">
          Your history
        </p>
        <h2 className="mt-2 font-display text-4xl text-slate-900">
          Completed trips
        </h2>
        {isLoading ? (
          <p className="mt-6 text-sm text-slate-500">Loading your trips...</p>
        ) : completedTrips.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            You have not completed any trips yet.
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {completedTrips.map((trip) => (
              <article
                key={trip.id}
                className="rounded-2xl bg-white p-5 shadow-sm ring-1 ring-slate-900/5"
              >
                <div className="flex items-start justify-between gap-3">
                  <span className="rounded-full bg-emerald-100 px-3 py-1 text-xs font-bold uppercase text-emerald-800">
                    Completed
                  </span>
                  <CalendarDays size={18} className="text-slate-400" />
                </div>
                <h3 className="mt-5 font-display text-2xl text-slate-900">
                  {trip.title}
                </h3>
                <p className="mt-2 line-clamp-2 text-sm leading-6 text-slate-500">
                  {getTripDescription(trip.description)}
                </p>
                {trip.end_date && (
                  <p className="mt-4 text-xs font-medium text-slate-500">
                    Finished {new Date(trip.end_date).toLocaleDateString()}
                  </p>
                )}
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="mt-12">
        <p className="text-xs font-bold uppercase tracking-[.18em] text-rose-600">
          Saved for later
        </p>
        <h2 className="mt-2 font-display text-4xl text-slate-900">
          Favorite destinations
        </h2>
        {isLoading ? (
          <p className="mt-6 text-sm text-slate-500">
            Loading your favorites...
          </p>
        ) : favorites.length === 0 ? (
          <div className="mt-6 rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
            You have not saved any favorite destinations yet.
          </div>
        ) : (
          <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {favorites.map((favorite) => (
              <article
                key={favorite.id}
                className="overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-slate-900/5"
              >
                <img
                  src={getImage(favorite.images)}
                  alt={favorite.name}
                  className="h-40 w-full object-cover"
                />
                <div className="p-5">
                  <div className="flex items-start justify-between gap-3">
                    <h3 className="font-display text-2xl text-slate-900">
                      {favorite.name}
                    </h3>
                    <Heart
                      size={18}
                      className="shrink-0 fill-rose-500 text-rose-500"
                    />
                  </div>
                  <p className="mt-2 flex items-center gap-1 text-sm text-slate-500">
                    <MapPin size={14} />{" "}
                    {[favorite.city, favorite.country]
                      .filter(Boolean)
                      .join(", ")}
                  </p>
                  <p className="mt-3 line-clamp-2 text-sm leading-6 text-slate-500">
                    {favorite.description}
                  </p>
                </div>
              </article>
            ))}
          </div>
        )}
      </section>
      {isPlanning && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/50 p-4">
          <form
            onSubmit={createTrip}
            className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-700">
                  New journey
                </p>
                <h2 className="mt-2 font-display text-3xl text-slate-900">
                  Plan a trip
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsPlanning(false)}
                aria-label="Close trip planner"
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </div>
            <div className="mt-6 space-y-4">
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Destination
                </span>
                <input
                  type="search"
                  value={tripForm.destination}
                  onChange={updateDestinationSearch}
                  autoComplete="off"
                  role="combobox"
                  aria-autocomplete="list"
                  aria-expanded={placeSuggestions.length > 0}
                  aria-controls="destination-suggestions"
                  placeholder="Leave blank for destination ideas, or enter a place"
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-600"
                />
                {isSearchingPlaces && <p className="mt-2 text-xs text-slate-500">Searching worldwide locations...</p>}
                {placeSearchError && <p role="status" className="mt-2 text-xs text-amber-700">{placeSearchError}</p>}
                {placeSuggestions.length > 0 && (
                  <ul id="destination-suggestions" role="listbox" className="mt-2 max-h-52 overflow-y-auto rounded-xl border border-slate-200 bg-white py-1 shadow-lg">
                    {placeSuggestions.map((place) => (
                      <li key={place.id} role="option" aria-selected={selectedDestination?.id === place.id}>
                        <button
                          type="button"
                          onClick={() => {
                            setAiPlan(null);
                            setSelectedDestination(place);
                            setTripForm((current) => ({ ...current, destination: place.label }));
                            setPlaceSuggestions([]);
                          }}
                          className="w-full px-4 py-2.5 text-left text-sm text-slate-700 hover:bg-emerald-50"
                        >
                          {place.label}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <p className="mt-2 text-xs text-slate-500">Powered by Open-Meteo Geocoding and GeoNames. You can also use a place not listed in suggestions.</p>
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Starting city or airport
                </span>
                <input
                  type="text"
                  value={tripForm.origin}
                  onChange={updateSearchField("origin")}
                  autoComplete="off"
                  placeholder="For example, Mumbai or BOM"
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                />
                <span className="mt-2 block text-xs text-slate-500">
                  We’ll match city names and airport codes for flight search.
                </span>
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    Start date
                  </span>
                  <input
                    type="date"
                    value={tripForm.start_date}
                    onChange={(event) =>
                      updateTripDates("start_date", event.target.value)
                    }
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    End date
                  </span>
                  <input
                    type="date"
                    min={tripForm.start_date}
                    value={tripForm.end_date}
                    onChange={(event) =>
                      updateTripDates("end_date", event.target.value)
                    }
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  />
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    Adult travelers
                  </span>
                  <select
                    value={tripForm.travelers}
                    onChange={updateSearchField("travelers")}
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  >
                    {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((count) => (
                      <option key={count} value={count}>{count}</option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    Price currency
                  </span>
                  <select
                    value={tripForm.currency}
                    onChange={updateSearchField("currency")}
                    className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  >
                    {["INR", "USD", "EUR", "GBP", "CAD", "AUD", "JPY", "CHF"].map((currency) => (
                      <option key={currency} value={currency}>{currency}</option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    Number of days
                  </span>
                  <input
                    type="number"
                    min="1"
                    max="30"
                    value={tripForm.days}
                    onChange={updateTripField("days")}
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                    placeholder="Calculated from dates (default 5)"
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    Budget
                  </span>
                  <input
                    type="number"
                    min="0"
                    value={tripForm.budget}
                    onChange={updateTripField("budget")}
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                    placeholder="Optional amount"
                  />
                </label>
              </div>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Interests and preferences
                </span>
                <textarea
                  value={tripForm.description}
                  onChange={updateTripField("description")}
                  className="min-h-24 w-full resize-y rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  placeholder="For example: local food, nature, history, travelling with kids"
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Preferred pace
                </span>
                <select
                  value={tripForm.travelStyle}
                  onChange={updateTripField("travelStyle")}
                  className="w-full rounded-xl border border-slate-200 bg-white px-4 py-3 text-sm outline-none focus:border-emerald-600"
                >
                  <option value="relaxed">Relaxed</option>
                  <option value="balanced">Balanced</option>
                  <option value="packed">Packed with activities</option>
                </select>
              </label>
              <button
                type="button"
                onClick={generateAiPlan}
                disabled={isGeneratingPlan || isCreatingTrip}
                className="inline-flex w-full items-center justify-center gap-2 rounded-full border border-emerald-800/20 bg-emerald-50 px-5 py-3 text-sm font-bold text-emerald-900 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-70"
              >
                <Sparkles size={17} />
                {isGeneratingPlan ? "Creating your suggestion..." : "Suggest a trip with AI"}
              </button>
              <p className="text-xs leading-5 text-slate-500">
                Your trip preferences are sent to Google Gemini for suggestions. Flight and stay searches send your route and dates to SerpApi; train and bus web search runs only if no flight offers are found. AI recommendations are a starting point, and provider prices or availability can change before booking.
              </p>
              {aiPlan && (
                <section className="rounded-2xl border border-violet-200 bg-violet-50 p-5">
                  <p className="flex items-center gap-2 text-xs font-bold uppercase tracking-[.16em] text-violet-800">
                    <Sparkles size={15} /> Your AI trip suggestion
                  </p>
                  <h3 className="mt-2 font-display text-2xl text-slate-900">
                    {aiPlan.destination}
                  </h3>
                  <p className="mt-2 text-sm leading-6 text-slate-600">
                    {aiPlan.overview}
                  </p>
                  {aiPlan.suggestedSpots.length > 0 && (
                    <div className="mt-4">
                      <p className="text-sm font-bold text-slate-800">
                        Recommended places
                      </p>
                      <ul className="mt-2 space-y-2">
                        {aiPlan.suggestedSpots.map((spot) => (
                          <li key={spot.name} className="text-sm leading-5 text-slate-600">
                            <span className="font-semibold text-slate-800">
                              {spot.name}:
                            </span>{" "}
                            {spot.reason}
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiPlan.itinerary.map((day) => (
                    <div key={day.day} className="mt-4 border-t border-violet-200 pt-3">
                      <p className="text-sm font-bold text-slate-800">
                        Day {day.day}: {day.title}
                      </p>
                      <ul className="mt-1 list-inside list-disc text-sm leading-6 text-slate-600">
                        {day.activities.map((activity, index) => (
                          <li key={`${day.day}-${index}`}>{activity}</li>
                        ))}
                      </ul>
                    </div>
                  ))}
                  {aiPlan.practicalNotes.length > 0 && (
                    <div className="mt-4 border-t border-violet-200 pt-3">
                      <p className="text-sm font-bold text-slate-800">
                        Helpful notes
                      </p>
                      <ul className="mt-1 list-inside list-disc text-sm leading-6 text-slate-600">
                        {aiPlan.practicalNotes.map((note, index) => (
                          <li key={index}>{note}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {aiPlan.budgetGuidance && (
                    <p className="mt-4 text-sm leading-6 text-slate-600">
                      <span className="font-bold text-slate-800">
                        Budget guidance:
                      </span>{" "}
                      {aiPlan.budgetGuidance}
                    </p>
                  )}
                  <section className="mt-5 border-t border-violet-200 pt-5">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <p className="text-xs font-bold uppercase tracking-[.16em] text-emerald-800">
                          Travel and stays
                        </p>
                        <h4 className="mt-1 font-display text-2xl text-slate-900">
                          Compare options separately
                        </h4>
                        <p className="mt-1 text-sm leading-5 text-slate-600">
                          Pick a flight and a stay independently. If no flight is found, we’ll search for train and bus alternatives.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={searchTravelAndStayOptions}
                        disabled={isSearchingOptions || isGeneratingPlan || isCreatingTrip}
                        className="inline-flex min-h-11 items-center justify-center gap-2 rounded-full bg-emerald-800 px-5 py-2.5 text-sm font-bold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-70"
                      >
                        <Plane size={16} />
                        {isSearchingOptions ? "Searching options..." : "Find flights and stays"}
                      </button>
                    </div>
                    <p className="mt-3 text-xs leading-5 text-slate-500">
                      Live flight and hotel searches use SerpApi. If no flights are found, use the Google train and bus search links to check services for your route and date. Verify schedules, prices, and availability with the provider.
                    </p>

                    {isSearchingOptions && (
                      <p role="status" className="mt-4 rounded-xl bg-white px-4 py-3 text-sm text-slate-600">
                        Searching flights and stays in parallel...
                      </p>
                    )}

                    {travelOptions && (
                      <div className="mt-5 grid gap-5 lg:grid-cols-2">
                        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                          <div className="flex items-center gap-2">
                            <Plane size={17} className="text-emerald-700" />
                            <h5 className="font-bold text-slate-900">Flight options</h5>
                          </div>
                          <p className="mt-2 text-xs leading-5 text-slate-500">{travelOptions.flights?.message}</p>
                          {travelOptions.flights?.offers?.length > 0 && (
                            <div className="mt-3 space-y-3">
                              {travelOptions.flights.offers.map((offer, index) => {
                                const selected = selectedFlightId === offer.id;
                                return (
                                  <div key={`flight-option-${offer.id}`}>
                                  <button
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => setSelectedFlightId(selected ? null : offer.id)}
                                    className={`w-full rounded-xl border p-4 text-left transition ${selected ? "border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700/15" : "border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/50"}`}
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div>
                                        {index === 0 && <span className="mb-2 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-900">Cheapest found</span>}
                                        <p className="font-bold text-slate-900">{offer.airline} <span className="font-normal text-slate-500">· One way</span></p>
                                        <p className="mt-1 text-xs text-slate-500">{(offer.legs || [{ from: offer.from, to: offer.to }]).map((leg) => `${leg.from} → ${leg.to}`).join(" · ")}{offer.stops === 0 ? " · direct" : ` · ${offer.stops} stop${offer.stops === 1 ? "" : "s"}`}</p>
                                      </div>
                                      <p className="shrink-0 text-right text-lg font-bold text-emerald-900">{formatTravelPrice(offer.amount, offer.currency)}</p>
                                    </div>
                                    <p className="mt-3 text-xs leading-5 text-slate-600">
                                      {(offer.legs || [{ departure: offer.departure, arrival: offer.arrival }]).map((leg) => `${leg.departure ? new Date(leg.departure).toLocaleString() : "Time unavailable"}${leg.arrival ? ` – ${new Date(leg.arrival).toLocaleString()}` : ""}`).join(" · ")}
                                      {offer.duration ? ` · ${offer.duration}` : ""}
                                    </p>
                                    <p className="mt-1 text-xs text-slate-500">{offer.baggage} · Select to add to your trip</p>
                                  </button>
                                  {offer.bookingUrl && <a href={offer.bookingUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-xs font-semibold text-emerald-800 underline">View current options on Google Flights</a>}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {travelOptions.flights?.status !== "ready" && travelOptions.transit && (
                            <div className="mt-4 rounded-xl bg-amber-50 p-4">
                              <div className="flex items-center justify-between gap-3">
                                <p className="text-sm font-bold text-amber-950">Train and bus search links</p>
                              </div>
                              <p className="mt-2 text-xs leading-5 text-slate-600">These Google links need no API key. Open them to check current services and fares, then save the searches with your trip.</p>
                              {travelOptions.transit.options?.length > 0 ? (
                                <div className="mt-3 space-y-2">
                                  {travelOptions.transit.options.map((option, index) => {
                                    const selected = selectedTransitOptions.includes(option);
                                    return (
                                      <button
                                        key={`${index}-${option}`}
                                        type="button"
                                        aria-pressed={selected}
                                        onClick={() => setSelectedTransitOptions((current) => selected ? current.filter((item) => item !== option) : [...current, option])}
                                        className={`w-full rounded-xl border p-3 text-left text-sm leading-6 transition ${selected ? "border-amber-800 bg-amber-100 ring-2 ring-amber-800/10" : "border-amber-200 bg-white hover:bg-amber-50"}`}
                                      >
                                        <span className="mb-1 block text-[10px] font-bold uppercase tracking-wide text-amber-900">{selected ? "Saved with trip" : "Save this search"}</span>
                                        {option}
                                      </button>
                                    );
                                  })}
                                </div>
                              ) : (
                                <p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-slate-700">{travelOptions.transit.summary || travelOptions.transit.message}</p>
                              )}
                              {travelOptions.transit.sources?.length > 0 && (
                                <div className="mt-3 border-t border-amber-200 pt-3">
                                  <p className="text-xs font-bold text-amber-950">Search sources</p>
                                  <ul className="mt-1 space-y-1">
                                    {travelOptions.transit.sources.map((source) => (
                                      <li key={source.url}>
                                        <a href={source.url} target="_blank" rel="noreferrer" className="break-all text-xs text-emerald-800 underline hover:text-emerald-950">{source.title}</a>
                                      </li>
                                    ))}
                                  </ul>
                                </div>
                              )}
                              {travelOptions.transit.suggestions?.length > 0 && (
                                <div className="mt-3 border-t border-amber-200 pt-3">
                                  {travelOptions.transit.suggestions.map((suggestion, index) => (
                                    <iframe
                                      key={`search-suggestions-${index}`}
                                      title={`Google Search suggestions ${index + 1}`}
                                      srcDoc={suggestion}
                                      sandbox="allow-scripts allow-popups"
                                      className="min-h-12 w-full border-0"
                                    />
                                  ))}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:p-5">
                          <div className="flex items-center gap-2">
                            <MapPin size={17} className="text-emerald-700" />
                            <h5 className="font-bold text-slate-900">Stay options</h5>
                          </div>
                          <p className="mt-2 text-xs leading-5 text-slate-500">{travelOptions.hotels?.message}</p>
                          {travelOptions.hotels?.hotels?.length > 0 && (
                            <div className="mt-3 space-y-3">
                              {travelOptions.hotels.hotels.map((hotel, index) => {
                                const selected = selectedHotelId === hotel.id;
                                return (
                                  <div key={`hotel-option-${hotel.id}`}>
                                  <button
                                    type="button"
                                    aria-pressed={selected}
                                    onClick={() => setSelectedHotelId(selected ? null : hotel.id)}
                                    className={`w-full rounded-xl border p-4 text-left transition ${selected ? "border-emerald-700 bg-emerald-50 ring-2 ring-emerald-700/15" : "border-slate-200 hover:border-emerald-400 hover:bg-emerald-50/50"}`}
                                  >
                                    <div className="flex items-start justify-between gap-3">
                                      <div>
                                        {index === 0 && <span className="mb-2 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-[10px] font-bold uppercase tracking-wide text-amber-900">Cheapest found</span>}
                                        <p className="font-bold text-slate-900">{hotel.name}</p>
                                        <p className="mt-1 text-xs text-slate-500">{hotel.room}{hotel.rating ? ` · ${hotel.rating} rating` : ""}</p>
                                      </div>
                                      <p className="shrink-0 text-right text-lg font-bold text-emerald-900">{formatTravelPrice(hotel.amount, hotel.currency)}</p>
                                    </div>
                                    {hotel.address && <p className="mt-3 text-xs text-slate-600">{hotel.address}</p>}
                                    <p className="mt-1 text-xs text-slate-500">{hotel.priceType === "estimated total" ? "Estimated stay total (nightly rate × nights; taxes may differ)" : hotel.priceType === "nightly rate" ? "Nightly rate" : "Total stay price"} · {hotel.cancellation} · Select to add to your trip</p>
                                  </button>
                                  {hotel.bookingUrl && <a href={hotel.bookingUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex text-xs font-semibold text-emerald-800 underline">View booking provider</a>}
                                  </div>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                    {travelOptions?.checkedAt && (
                      <p className="mt-3 text-right text-[11px] text-slate-400">
                        Prices checked {new Date(travelOptions.checkedAt).toLocaleString()}; availability and fares can change.
                      </p>
                    )}
                  </section>
                  <button
                    type="button"
                    onClick={saveAiPlan}
                    disabled={isCreatingTrip || isGeneratingPlan}
                    className="mt-5 inline-flex w-full items-center justify-center gap-2 rounded-full bg-emerald-800 px-5 py-3 text-sm font-bold text-white hover:bg-emerald-900 disabled:cursor-not-allowed disabled:opacity-70"
                  >
                    <Save size={17} />{" "}
                    {isCreatingTrip ? "Saving to My trips..." : "Save suggestion to My trips"}
                  </button>
                </section>
              )}
            </div>
            {!aiPlan && (
              <button
                type="submit"
                disabled={isCreatingTrip || isGeneratingPlan}
                className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-emerald-800 px-5 py-3.5 text-sm font-bold text-white hover:bg-emerald-900 disabled:opacity-70"
              >
                <Save size={17} />{" "}
                {isCreatingTrip ? "Creating trip..." : "Create trip"}
              </button>
            )}
          </form>
        </div>
      )}
      {isEditing && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/50 p-4">
          <form
            onSubmit={saveProfile}
            className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-3xl bg-white p-6 shadow-2xl sm:p-8"
          >
            <div className="flex items-start justify-between">
              <div>
                <p className="text-xs font-bold uppercase tracking-[.18em] text-emerald-700">
                  Account settings
                </p>
                <h2 className="mt-2 font-display text-3xl text-slate-900">
                  Edit profile
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setIsEditing(false)}
                aria-label="Close edit profile"
                className="rounded-full p-2 text-slate-500 hover:bg-slate-100"
              >
                <X size={20} />
              </button>
            </div>
            <div className="mt-6 space-y-4">
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Profile image
                </span>
                <input
                  type="file"
                  accept="image/*"
                  onChange={(event) =>
                    setProfileImage(event.target.files[0] || null)
                  }
                  className="block w-full rounded-xl border border-slate-200 px-4 py-3 text-sm file:mr-4 file:rounded-full file:border-0 file:bg-emerald-100 file:px-3 file:py-2 file:font-bold file:text-emerald-800"
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Name
                </span>
                <input
                  value={form.fullName}
                  onChange={updateField("fullName")}
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  required
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Email
                </span>
                <input
                  type="email"
                  value={form.email}
                  onChange={updateField("email")}
                  className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  required
                />
              </label>
              <label className="block">
                <span className="mb-2 block text-sm font-bold text-slate-700">
                  Bio
                </span>
                <textarea
                  value={form.bio}
                  onChange={updateField("bio")}
                  className="min-h-24 w-full resize-y rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                />
              </label>
              <div className="grid gap-4 sm:grid-cols-2">
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    City
                  </span>
                  <input
                    value={form.city}
                    onChange={updateField("city")}
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  />
                </label>
                <label className="block">
                  <span className="mb-2 block text-sm font-bold text-slate-700">
                    Country
                  </span>
                  <input
                    value={form.country}
                    onChange={updateField("country")}
                    className="w-full rounded-xl border border-slate-200 px-4 py-3 text-sm outline-none focus:border-emerald-600"
                  />
                </label>
              </div>
            </div>
            <button
              type="submit"
              disabled={isSaving}
              className="mt-6 inline-flex w-full items-center justify-center gap-2 rounded-full bg-emerald-800 px-5 py-3.5 text-sm font-bold text-white hover:bg-emerald-900 disabled:opacity-70"
            >
              <Save size={17} /> {isSaving ? "Saving..." : "Save changes"}
            </button>
          </form>
        </div>
      )}
    </section>
  );
};

export default Profile;
