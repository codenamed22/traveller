"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { signIn, signOut } from "next-auth/react";
import { ZodError } from "zod";
import { Temporal } from "@js-temporal/polyfill";
import { ArrowDown, ArrowUp, ArrowUpRight, BookOpen, CalendarDays, Check, ChevronDown, Clapperboard, Compass, Copy, Download, Eye, FileInput, Navigation, FolderOpen, Hotel, List, LoaderCircle, LockKeyhole, Map, MapPin, MapPinOff, Plus, Route, Save, Search, Settings2, ShieldCheck, Star, TicketPercent, Trash2, UserRound, X } from "lucide-react";
import { Dialog } from "./Dialog";
import { ImportReview } from "./ImportReview";
import { TripMap } from "./TripMap";
import { PlacePhotos } from "./PlacePhotos";
import { TransferFields, TransferLine } from "./TransferFields";
import { Tickets } from "./Tickets";
import { ticketsFor, type Ticket, type TicketPlace } from "@/lib/tickets";
import { deleteTicket, uploadTicket } from "@/lib/ticket-upload";
import { VisitTimingFields } from "./VisitTiming";
import { NewTripDialog } from "./NewTripDialog";
import { PlanningDialog } from "./PlanningDialog";
import { DraftPlanDialog } from "./PlanDraft";
import { DayRecoveryDialog } from "./DayRecoveryDialog";
import { ExportMenu } from "./ExportMenu";
import { draftExport, exportFilename, itineraryHtml, itineraryText } from "@/lib/export";
import { acceptedDraftTrip, draftBase, draftCurrent, newDraft, type PlanDraft } from "@/lib/plan-draft";
import { openPrintable } from "@/lib/save-file";
import { applyDayRecovery, newDayProgress, recoveryMinute, recoveryPlanKey, remainingIds, validateDayRecovery, type CheckedNextRoute, type DayProgress, type RecoveryRequest } from "@/lib/day-recovery";
import { duplicateStopPairs, mergeReviewedDuplicate } from "@/lib/duplicates";
import type { ExtractionServices } from "@/lib/import";
import { applyJournalAction, withJournal, type JournalAction } from "@/lib/journal";
import { asJourney, cityPreset, duplicateJourney, journeySchema, popularCities, restoreJourney, type Journey, type StoredTrip } from "@/lib/journey";
import { validateSchedule } from "@/lib/schedule-validation";
import { placePhotoResponseSchema, type PlacePhoto } from "@/lib/place-photos";
import { alternativeGroups } from "@/lib/visit-slots";
import { aboutLines, changeStartDate, dayStart, endpointKey, formatMinute, hotelReturnAllowance, isMustSee, maxStopsPerCity, mustSeePriority, newStop, newTrip, persistedPlan, planningFixSchema, planningKey, planningPreferences, plannedStopIds, provisionalPlanSchema, tripDate, tripSchema, instantForMinute, type DayPlan, type Place, type PlanningPreview, type PlanResult, type SavedPlan, type Stop, type Trip } from "@/lib/trip";
import { OmittedPlaces } from "./OmittedPlaces";
import { LegDetails } from "./LegDetails";
import { PlaceAbout, PlaceAboutFields } from "./PlaceAbout";
import { ShareTrip } from "./ShareTrip";
import { TripMode } from "./TripMode";
import { RecapDialog } from "./Recap";
import { hasRecap } from "@/lib/recap";
import { tripModeDays } from "@/lib/trip-mode";
import { applyTransportAction, mergeTransportEntries, suggestedTransitApp, transitApp, withoutTransportEntries, withTransitApp, withTransportCard, type TransitApp, type TransportAction, type TransportCard } from "@/lib/transport";
import { adviceText, faresToCheck, passAdvice, transportStatus, withFares } from "@/lib/transport-status";
import type { FoundFare } from "@/lib/fares";
import { TransportCardFields } from "./TransportPanel";
import { MealGap } from "./MealGap";
import { mealMinutes, routineGaps, type RoutineGap } from "@/lib/gaps";
import type { NearbyPlace } from "@/lib/nearby";
import { inApp, postToApp } from "@/lib/native-bridge";
import { saveFile } from "@/lib/save-file";
import { nativeStore, nativeTripMode } from "@/lib/native-trip-mode";
import { createNativeApi, type NativeApi } from "./nativeApi";
import { loadForecasts, useForecasts } from "./useForecasts";
import { RainWarning, WeatherBadge, WeatherCredit } from "./Weather";
import { rainWarningFor, swapPrompt } from "@/lib/weather";
import { fetchPlacePhoto } from "./usePlacePhotos";
import { applyOperations, ticketTargets, type Operation } from "@/lib/assistant-ops";
import { Assistant, type ApplyOutcome, type AssistantHandle, type ChatFile } from "./Assistant";

// "Paris, France" reads as "Paris" inside a sentence.
const offlineMessage = "Offline, not saved yet";
const cityName = (city: string, fallback: string) => city.split(",")[0].trim() || fallback;
const shortDate = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
export type AppConfig = { auth: boolean; database: boolean; maps: boolean; routes: boolean; ai: boolean; extraction?: ExtractionServices; timing?: boolean; assistant?: { model: string; thoroughModel?: string } | null; email: string | null };
type SavedTrip = { data: StoredTrip; revision: number; plan: SavedPlan | null; shared?: boolean; updatedAt: string };
type PhotoSession = { key: string; total?: number; frames: Partial<Record<number, PlacePhoto | null>>; loading: number[]; errors: number[] };

// The planner's place details, with those of places kept for spare time (which it doesn't look up) kept from before.
function withSparePlaces(planned: Record<string, Place>, trip: Trip, known: Record<string, Place>) {
  const spare = Object.entries(known).filter(([id]) => trip.stops.some((stop) => stop.id === id && stop.spare));
  return spare.length ? { ...Object.fromEntries(spare), ...planned } : planned;
}

function withoutDraft(journey: Journey, cityId: string): Journey {
  if (!journey.drafts?.[cityId]) return journey;
  const { [cityId]: _dropped, ...drafts } = journey.drafts;
  void _dropped;
  return { ...journey, drafts: Object.keys(drafts).length ? drafts : undefined };
}

async function requestJson(url: string, body?: unknown, method = "POST", signal?: AbortSignal) {
  const response = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : undefined, body: body ? JSON.stringify(body) : undefined, signal });
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) {
    const fixes = planningFixSchema.array().safeParse(data?.fixes);
    throw Object.assign(new Error(data?.error ?? "The request failed."), { status: response.status }, fixes.success ? { fixes: fixes.data } : {});
  }
  return data;
}

export function TripPlanner({ initialTrip, initialSaved, initialList, config }: { initialTrip: Trip; initialSaved: SavedTrip | null; initialList: SavedTrip[] | null; config: AppConfig }) {
  const dayTabs = useRef<HTMLDivElement>(null);
  const [restored] = useState(() => { const parsed = initialSaved ? journeySchema.safeParse(asJourney(initialSaved.data, initialSaved.plan)) : null; return parsed?.success ? parsed.data : null; });
  const [journey, setJourney] = useState(() => restored ?? asJourney(initialTrip));
  const [activeCity, setActiveCity] = useState(() => (restored ?? asJourney(initialTrip)).cities[0].id);
  const trip = journey.cities.find((city) => city.id === activeCity) ?? journey.cities[0];
  const savedPlan = journey.plans[trip.id] ?? null;
  const [revision, setRevision] = useState(restored && initialSaved ? initialSaved.revision : 0);
  const [savedFor, setSavedFor] = useState(restored ? JSON.stringify(restored) : "");
  const [placeState, setPlaces] = useState<Record<string, Place>>({});
  const places = useMemo(() => {
    const stored: Record<string, Place> = {};
    if (trip.hotelPlaceId && trip.hotelLocation) stored.hotel = { id: trip.hotelPlaceId, name: trip.hotel, address: "", location: trip.hotelLocation };
    for (const stop of trip.stops) if (stop.placeId && stop.location) stored[stop.id] = { id: stop.placeId, name: stop.name, address: "", location: stop.location };
    const confirmed = Object.fromEntries(Object.entries(savedPlan?.snapshot?.places ?? {}).filter(([id, place]) => id === "hotel"
      ? trip.hotelPlaceId === place.id : trip.stops.some((stop) => stop.id === id && stop.placeId === place.id)));
    return { ...confirmed, ...stored, ...placeState };
  }, [trip, placeState, savedPlan]);
  const [resultState, setResult] = useState<PlanResult | null>(null);
  const result: PlanResult | null = resultState ?? (savedPlan?.snapshot ? { schedule: savedPlan.snapshot.schedule, places: savedPlan.snapshot.places, verified: false } : null);
  const [plannedFor, setPlannedFor] = useState("");
  const [day, setDay] = useState(0);
  const [selected, setSelected] = useState<string | null>(null);
  const [photoSession, setPhotoSession] = useState<PhotoSession | null>(null);
  const photoSessionRef = useRef<PhotoSession | null>(null);
  const activePhotoKeyRef = useRef<string | null>(null);
  const photoRequests = useRef(new globalThis.Map<string, AbortController>());
  const [view, setView] = useState<"list" | "map">("list");
  const [tab, setTab] = useState<"places" | "itinerary">("places");
  const [importOpen, setImportOpen] = useState(false);
  const [duplicateReview, setDuplicateReview] = useState<{ ignored: string[]; keepId: string | null; error: string } | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [planningOpen, setPlanningOpen] = useState(false);
  const [draftOpen, setDraftOpen] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [refreshOpen, setRefreshOpen] = useState(false);
  const [refreshPreview, setRefreshPreview] = useState<{ result: PlanResult; trip: Trip; tripKey: string; planKey: string } | null>(null);
  const refreshAbort = useRef<AbortController | null>(null);
  const [recoveryOpen, setRecoveryOpen] = useState(false);
  const [recoveryAdd, setRecoveryAdd] = useState<string>();
  const [now, setNow] = useState(() => Temporal.Now.instant());
  const [liveDay, setLiveDay] = useState<{ cityId: string; version: number; planKey: string; day: DayPlan; checkedAt: string; departureAt: string; origin: RecoveryRequest["origin"] }>();
  const [liveRoute, setLiveRoute] = useState<CheckedNextRoute & { cityId: string; day: number; version: number; planKey: string }>();
  const [setup, setSetup] = useState<"new" | "add" | null>(null);
  const [savedTrips, setSavedTrips] = useState<SavedTrip[] | null>(initialList);
  // Which saved trips are shared for viewing, by trip id.
  const [tripMode, setTripMode] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [tripExit, setTripExit] = useState(0);
  const nativeOpen = useRef(false);
  const replanAfterTrip = useRef<string | null>(null);
  // Assistant changes that can still be undone: the trip before, and the trip they produced.
  const assistantUndo = useRef(new globalThis.Map<string, { before: Journey; after: string; changed: boolean; tickets: string[] }>());
  const assistant = useRef<AssistantHandle>(null);
  const [shared, setShared] = useState<Record<string, boolean>>(() => Object.fromEntries([...(initialSaved ? [initialSaved] : []), ...(initialList ?? [])].map((entry) => [entry.data.id, Boolean(entry.shared)])));
  const [search, setSearch] = useState<{ id: string; query: string } | null>(null);
  const [matches, setMatches] = useState<Place[]>([]);
  const [hasSearched, setHasSearched] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [adding, setAdding] = useState("");
  const backupInput = useRef<HTMLInputElement>(null);
  const editVersion = useRef(0);
  const cityViews = useRef<Record<string, { places: Record<string, Place>; result: PlanResult | null; plannedFor: string }>>({});
  const snapshot = JSON.stringify(journey);
  const canUseServices = Boolean(config.email && config.database);
  // Tickets are kept with the saved trip, so they need it saved once.
  const ticketsSaved = canUseServices && revision > 0;
  const [tickets, setTickets] = useState<{ tripId: string; list: Ticket[] }>({ tripId: "", list: [] });
  const tripTickets = tickets.tripId === journey.id ? tickets.list : [];
  const forecasts = useForecasts(journey.cities, journey.plans);
  const canSwap = Boolean(canUseServices && config.assistant);
  const assistantModel = config.assistant?.model;
  // Autosave skips a trip that doesn't check out; say why, or edits quietly stop being saved.
  const saveBlocker = canUseServices && snapshot !== savedFor ? journeySchema.safeParse(journey).error?.issues[0]?.message : undefined;
  const canPlan = canUseServices && config.routes;
  const saving = useRef(false);
  const [offlineSave, setOfflineSave] = useState(false);
  const [saveRetry, setSaveRetry] = useState(0);
  const heldJourney = useRef(journey.id);
  useEffect(() => { const timer = setInterval(() => setNow(Temporal.Now.instant()), 60_000); return () => clearInterval(timer); }, []);
  // On phones the day tabs scroll sideways; keep the chosen day, such as one just added, in view.
  useEffect(() => { dayTabs.current?.querySelector("[aria-pressed=true]")?.scrollIntoView?.({ block: "nearest", inline: "nearest" }); }, [day, trip.days]);
  // A reload on #trip reopens trip mode. The hash is only known in the browser, after hydration.
  useEffect(() => { if (window.location.hash.startsWith("#trip") && journey.cities.some((city) => journey.plans[city.id]?.snapshot)) openTripMode(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!canUseServices || snapshot === savedFor || busy) return;
    const parsed = journeySchema.safeParse(journey);
    if (!parsed.success) return;
    const timer = setTimeout(async () => {
      if (saving.current) return;
      saving.current = true;
      try {
        try {
          const response = await requestJson(`/api/trips/${journey.id}`, { journey: parsed.data, revision }, "PUT");
          setRevision(response.revision); setSavedFor(snapshot);
        } catch (cause) {
          if ((cause as { status?: number }).status !== 409 || !await saveOnNewer(parsed.data)) throw cause;
        }
        if (offlineSave) { setOfflineSave(false); setError((current) => current === offlineMessage ? "" : current); }
      } catch (cause) {
        // fetch fails with a TypeError when there's no connection; that save is tried again (below).
        if (cause instanceof TypeError) { setOfflineSave(true); setError(offlineMessage); }
        else setError(cause instanceof Error ? cause.message : "Autosave failed.");
      }
      finally { saving.current = false; }
    }, 1500);
    return () => clearTimeout(timer);
  }, [snapshot, savedFor, busy, canUseServices, revision, journey, saveRetry, offlineSave]); // eslint-disable-line react-hooks/exhaustive-deps
  // Another device saved the trip first. When all that changed here is what was recorded on transport cards, such as a
  // ride added on the phone while the laptop had the trip open, it's added to the newer copy instead of failing.
  async function saveOnNewer(local: Journey) {
    const saved = savedFor ? journeySchema.safeParse(JSON.parse(savedFor)) : null;
    if (!saved?.success || JSON.stringify(withoutTransportEntries(saved.data)) !== JSON.stringify(withoutTransportEntries(local))) return false;
    const latest: SavedTrip = await requestJson(`/api/trips/${local.id}`, undefined, "GET");
    const merged = journeySchema.parse(mergeTransportEntries(journeySchema.parse(asJourney(latest.data, latest.plan)), local));
    const response = await requestJson(`/api/trips/${local.id}`, { journey: merged, revision: latest.revision }, "PUT");
    const sent = JSON.stringify(local);
    setJourney((current) => {
      if (JSON.stringify(current) === sent) return merged;
      // Changed again meanwhile: those changes stay, with the entries from both.
      const transport = mergeTransportEntries(merged, current).transport;
      return { ...current, ...(transport ? { transport } : {}) };
    });
    setRevision(response.revision); setSavedFor(JSON.stringify(merged));
    return true;
  }
  // Google's fares for the rides each card counts, looked up while the trip is open with a connection and kept on it, so
  // trip mode and the phone have them. Each city is asked at most once an hour.
  const fareChecks = useRef(new globalThis.Map<string, number>());
  useEffect(() => {
    if (!canUseServices || !journey.transport) return;
    const timer = setTimeout(() => {
      if (navigator.onLine === false) return;
      const now = Temporal.Now.instant();
      for (const city of journey.cities) {
        const last = fareChecks.current.get(city.id);
        if (last !== undefined && Date.now() - last < 3_600_000) continue;
        const legs = faresToCheck(journey, city.id, now);
        if (!legs.length) continue;
        fareChecks.current.set(city.id, Date.now());
        const preference = planningPreferences(city).transitPreference;
        requestJson("/api/fares", { ...(preference !== "DEFAULT" ? { preference } : {}), legs: legs.map(({ key, lines, origin, destination, departure }) => ({ key, lines, origin, destination, departure })) })
          .then((response: { fares: Record<string, FoundFare> }) => setJourney((current) => withFares(current, city.id, legs, response.fares, Temporal.Now.instant())))
          .catch(() => undefined);
      }
    }, 3000);
    return () => clearTimeout(timer);
  }, [canUseServices, journey]);
  // A save that failed for want of a connection, such as on the street, is tried again every 20 seconds and as soon as
  // the connection is back.
  useEffect(() => {
    if (!offlineSave) return;
    const retry = () => setSaveRetry((value) => value + 1);
    const timer = setInterval(retry, 20_000);
    window.addEventListener("online", retry);
    return () => { clearInterval(timer); window.removeEventListener("online", retry); };
  }, [offlineSave]);
  // Native trip mode redraws from a fresh snapshot whenever the trip changes, such as after Done.
  useEffect(() => { if (nativeOpen.current) postToApp("travellerTripMode", { type: "update", snapshot: nativeSnapshot() }); }, [journey, tickets, forecasts]); // eslint-disable-line react-hooks/exhaustive-deps
  // The app keeps each trip it's seen, for leave reminders, and needs to know which trip this page holds; it gets the
  // trip shortly after each change, planned or not.
  // `saved` says the trip as sent is saved, so the app can let go of changes it kept on the phone until then.
  useEffect(() => {
    if (!inApp()) return;
    const saved = !canUseServices || snapshot === savedFor;
    const timer = setTimeout(() => postToApp("travellerTripMode", { type: "sync", snapshot: nativeSnapshot(), saved }), 2000);
    return () => clearTimeout(timer);
  }, [journey, savedFor, tickets, forecasts]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!ticketsSaved) return;
    const tripId = journey.id;
    let current = true;
    requestJson(`/api/trips/${tripId}/tickets`, undefined, "GET").then((data) => { if (current) setTickets({ tripId, list: data.tickets ?? [] }); }).catch(() => undefined);
    return () => { current = false; };
  }, [journey.id, ticketsSaved]);
  // The app also keeps every other trip still to come, so trip mode and reminders work for it without a connection or
  // opening it here first. Sent on load and again when the page comes back into view, at most every 10 minutes.
  useEffect(() => { heldJourney.current = journey.id; }, [journey.id]);
  useEffect(() => {
    if (!inApp() || !canUseServices) return;
    let last = 0;
    const store = async () => {
      if (document.visibilityState === "hidden" || Date.now() - last < 600_000) return;
      last = Date.now();
      try {
        const response: { trips: SavedTrip[]; tickets?: Ticket[] } = await requestJson("/api/trips", undefined, "GET");
        const journeys = response.trips.flatMap((entry) => { const parsed = journeySchema.safeParse(asJourney(entry.data, entry.plan)); return parsed.success ? [parsed.data] : []; });
        const forecasts = Object.assign({}, ...await Promise.all(journeys.map((stored) => loadForecasts(stored.cities, stored.plans))));
        postToApp("travellerTripMode", { type: "store", ...nativeStore(response.trips, heldJourney.current, Temporal.Now.instant(), response.tickets, forecasts) });
      } catch { last = 0; }
    };
    void store();
    document.addEventListener("visibilitychange", store);
    return () => document.removeEventListener("visibilitychange", store);
  }, [canUseServices]);
  // What native trip mode calls, with this render's trip; replaced on every render.
  useEffect(() => {
    if (!inApp()) return;
    const target = window as unknown as { travellerNative?: NativeApi };
    target.travellerNative = createNativeApi({
      journey, recordProgress: recordCityProgress, recordJournal, recordTransport,
      adjustToday(cityId, targetDay, add) { nativeOpen.current = false; adjustToday(cityId, targetDay, add); },
      opened() { nativeOpen.current = true; },
      ...(canSwap ? { swap(cityId: string, targetDay: number, stopId: string) { nativeOpen.current = false; swapVisit(cityId, targetDay, stopId); } } : {}),
      closed() { nativeOpen.current = false; leaveTripMode(); },
      ...(canLoadPhotos ? { photo: (placeId: string, index: number) => fetchPlacePhoto(placeId, index) } : {}),
      // The status too, so the app tells a refusal (keep no longer) from no connection (fetch throws; try again later).
      ...(canUseServices ? { send: async (journeyId: string, actions: unknown[]) => {
        const response = await fetch(`/api/trips/${journeyId}/progress`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ actions }) });
        return { status: response.status, body: await response.json().catch(() => null) };
      } } : {}),
      ...(canUseServices && assistantModel ? { captions: async (summary: unknown) => {
        const response = await fetch("/api/captions", { method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ summary, consent: true, provider: { provider: "openrouter", model: assistantModel }, operationId: crypto.randomUUID() }) });
        const body = await response.json().catch(() => null);
        return response.ok ? body : { error: body?.error ?? "Couldn't suggest captions." };
      } } : {}),
    });
    return () => { delete target.travellerNative; };
  });
  const baselineDay = result?.schedule.days.find((entry) => entry.day === day);
  // The city's public transport app: the traveller's own, or the city's when they haven't set one.
  const appSetting = journey.transport?.[trip.id]?.app ?? { name: "", url: "" };
  const suggestedApp = suggestedTransitApp(trip.city);
  const cityApp = transitApp(trip, journey.transport);
  function editTransitApp(patch: Partial<TransitApp>) {
    setJourney((current) => ({ ...current, transport: withTransitApp(current.transport, trip.id, { ...(current.transport?.[trip.id]?.app ?? { name: "", url: "" }), ...patch }) }));
  }
  const date = tripDate(trip, day);
  const execution = journey.execution?.[trip.id]?.[date];
  const savedRecovery = execution?.remaining?.snapshot;
  // The same places as when `plannedFor` was worked out: the itinerary's, and today's adjusted plan.
  const planned = plannedStopIds(result?.schedule.days, savedRecovery ? [savedRecovery.day] : undefined);
  const omitted = result?.schedule.omitted ?? [];
  const stale = savedRecovery ? planningKey(savedRecovery.trip, planned, omitted) !== planningKey(trip, planned, omitted) : Boolean(result && (plannedFor || planningKey(savedPlan?.snapshot?.trip, planned, omitted)) !== planningKey(trip, planned, omitted));
  const dayStopIds = savedPlan?.days.find((entry) => entry.day === day)?.stopIds ?? baselineDay?.visits.map((visit) => visit.stopId) ?? execution?.baselineStopIds;
  const progress = execution ?? newDayProgress(trip, day, dayStopIds ?? []);
  function formatActual(minute: number) {
    try { return formatMinute({ ...trip, timeZone: progress.timeZone ?? trip.timeZone }, day, minute); }
    catch { return `${Math.round(minute)} elapsed min`; }
  }
  const checkedDay = liveDay?.cityId === trip.id && liveDay.day.day === day && liveDay.version === progress.version && liveDay.planKey === recoveryPlanKey(trip, day, dayStopIds ?? []) ? liveDay : undefined;
  const checkedRoute = liveRoute?.cityId === trip.id && liveRoute.day === day && liveRoute.version === progress.version && liveRoute.planKey === recoveryPlanKey(trip, day, dayStopIds ?? []) ? liveRoute : undefined;
  const currentDay = checkedDay?.day ?? savedRecovery?.day ?? (execution ? undefined : baselineDay);
  const itineraryTrip = checkedDay ? trip : savedRecovery?.trip ?? savedPlan?.snapshot?.trip ?? trip;
  let isToday = false;
  try { isToday = date === now.toZonedDateTimeISO(trip.timeZone).toPlainDate().toString(); } catch { isToday = false; }
  function recordProgress(next: DayProgress) { recordCityProgress(trip.id, date, next); }
  // Progress for any city and date; trip mode records it for the day it shows, and Undo can remove it again.
  function recordCityProgress(cityId: string, progressDate: string, next: DayProgress | undefined) {
    editVersion.current++; setLiveDay(undefined); setLiveRoute(undefined);
    setJourney((current) => {
      const city = { ...current.execution?.[cityId] };
      if (next) city[progressDate] = next; else delete city[progressDate];
      return { ...current, execution: { ...current.execution, [cityId]: city } };
    });
  }
  // A note or favourite from trip mode, the recap or the app, applied to the trip as it is by then.
  function recordJournal(action: JournalAction) {
    setJourney((current) => {
      try { const change = applyJournalAction(current, action); return withJournal(current, change.cityId, change.date, change.entry); } catch { return current; }
    });
  }
  // A top-up, a ride or what the card shows, from trip mode or the app, applied to the trip as it is by then.
  function recordTransport(action: TransportAction) {
    setJourney((current) => {
      try { return applyTransportAction(current, action, Temporal.Now.instant()).journey; } catch { return current; }
    });
  }
  function editTransportCard(card: TransportCard | undefined) {
    setJourney((current) => ({ ...current, transport: withTransportCard(current.transport, trip.id, card) }));
  }
  const tripModeReady = journey.cities.some((city) => journey.plans[city.id]?.snapshot);
  const recapReady = useMemo(() => tripModeReady && hasRecap(journey, now), [tripModeReady, journey, now]);
  // The day's rides on the city's card against a day pass, or its bank card's cap.
  const passTip = useMemo(() => {
    const status = transportStatus(journey, trip.id, now);
    const advice = status && passAdvice(status, trip.timeZone).find((each) => each.date === date);
    return status && advice ? adviceText(status.card, advice) : undefined;
  }, [journey, trip.id, trip.timeZone, now, date]);
  const todayInTrip = useMemo(() => tripModeReady && tripModeDays(journey.cities, journey.plans, journey.execution, now).some((entry) => entry.isToday), [tripModeReady, journey, now]);
  const mapSchedule = tab === "places" ? null : checkedDay ? { generatedAt: checkedDay.checkedAt, warnings: [], omitted: [], days: [checkedDay.day] } : savedRecovery ? { generatedAt: savedRecovery.checkedAt, warnings: [], omitted: [], days: [savedRecovery.day] } : execution ? null : result?.schedule ?? null;
  const markerOrder = tab === "places"
    ? savedPlan?.days.slice().sort((left, right) => left.day - right.day).flatMap((entry) => entry.stopIds)
    : currentDay?.visits.map((visit) => visit.stopId);
  // Places for spare time that could go on this day, as grey pins beside the itinerary, as in trip mode.
  const mapExtras = tab === "itinerary" ? trip.stops.flatMap((stop) => (stop.spare || savedPlan?.omitted.includes(stop.id)) && !stop.fixedTime && stop.placeId && stop.location && (stop.day === null || stop.day === day) && !markerOrder?.includes(stop.id) ? [{ id: stop.id, name: stop.name, location: stop.location, placeId: stop.placeId, note: stop.note }] : []) : undefined;
  const mapOrigin = checkedRoute?.origin ?? checkedDay?.origin ?? savedRecovery?.origin;
  const mapLocation = mapOrigin?.location ?? (mapOrigin ? places[mapOrigin.id]?.location : undefined);
  const itineraryPlaces = savedRecovery?.places ?? savedPlan?.snapshot?.places ?? places;
  const recoveryOrigin = checkedDay?.origin ?? savedRecovery?.origin;
  const recoveryPlaces = recoveryOrigin ? { ...(checkedDay ? places : itineraryPlaces), current: { id: recoveryOrigin.location ? "" : itineraryPlaces[recoveryOrigin.id]?.id ?? "", name: recoveryOrigin.location ? "Current device location" : recoveryOrigin.id === "hotel" ? itineraryTrip.hotel : itineraryTrip.stops.find((stop) => stop.id === recoveryOrigin.id)?.name ?? "Current location", address: "", location: recoveryOrigin.location ?? itineraryPlaces[recoveryOrigin.id]?.location ?? { lat: 0, lng: 0 } } } : itineraryPlaces;
  // Meals the day's plan leaves out that are still to come; a day replanned since it began has had its breakfast.
  const mealGaps = currentDay && !checkedDay ? routineGaps(trip, { days: [currentDay] }, recoveryPlaces).filter((gap) => {
    if (savedRecovery && gap.meal === "breakfast") return false;
    try { return instantForMinute(itineraryTrip, day, gap.end).epochMilliseconds > now.epochMilliseconds; } catch { return true; }
  }) : [];
  const lastVisit = currentDay?.visits.at(-1)?.stopId;
  const afterReturn = (gap: RoutineGap) => Boolean(currentDay?.returnLeg) && gap.near === "hotel" && gap.after === lastVisit;
  const mealRow = (gap: RoutineGap) => <MealGap key={`${gap.date}:${gap.meal}`} gap={gap} start={formatMinute(itineraryTrip, day, gap.start)} end={formatMinute(itineraryTrip, day, gap.end)} action={(place) => <button type="button" className="button secondary small" aria-label={`Add ${place.name}`} onClick={() => addMeal(gap, place)}><Plus size={14} />Add</button>} />;
  // Rain likely during an outdoor visit on the day shown.
  const rainAt = (stop: Stop, visit: { start: number; end: number }) => {
    try { return rainWarningFor(forecasts[trip.id], itineraryTrip, stop, recoveryPlaces[stop.id], instantForMinute(itineraryTrip, day, visit.start).epochMilliseconds, instantForMinute(itineraryTrip, day, visit.end).epochMilliseconds); } catch { return undefined; }
  };
  const photoPlaces = tab === "itinerary" ? recoveryPlaces : places;
  const photoTrip = tab === "itinerary" ? itineraryTrip : trip;
  const photoStop = selected ? photoTrip.stops.find((stop) => stop.id === selected) ?? trip.stops.find((stop) => stop.id === selected) : undefined;
  const photoPlaceId = selected === "hotel" ? photoPlaces.hotel?.id ?? photoTrip.hotelPlaceId : selected ? photoPlaces[selected]?.id ?? photoStop?.placeId : undefined;
  const photoKey = photoPlaceId ? `${trip.id}:${photoPlaceId}` : null;
  const canLoadPhotos = canUseServices && config.routes;
  const activePhotoSession = photoSession?.key === photoKey ? photoSession : null;
  const photoFrames = activePhotoSession?.frames ?? {};
  const photoLoading = Object.fromEntries(activePhotoSession?.loading.map((index) => [index, true]) ?? []);
  const photoErrors = Object.fromEntries(activePhotoSession?.errors.map((index) => [index, true]) ?? []);
  const photoDisabledMessage = !photoPlaceId ? "Confirm this place to view photos" : !canLoadPhotos ? "Photos are unavailable" : undefined;
  const plannedCount = result?.schedule.days.reduce((sum, entry) => sum + entry.visits.length, 0) ?? 0;

  function cancelPhotoRequests(keepKey?: string) {
    for (const [requestKey, controller] of photoRequests.current) {
      if (keepKey && requestKey.startsWith(`${keepKey}:`)) continue;
      controller.abort(); photoRequests.current.delete(requestKey);
    }
  }

  function setPhotoSessionValue(next: PhotoSession | null) {
    photoSessionRef.current = next;
    setPhotoSession(next);
  }

  async function requestPhoto(key: string, placeId: string, index: number, retry = false) {
    if (!canLoadPhotos || activePhotoKeyRef.current !== key) return;
    let session = photoSessionRef.current;
    if (session?.key !== key) {
      session = { key, frames: {}, loading: [], errors: [] };
      setPhotoSessionValue(session);
    }
    if (session.total !== undefined && index >= session.total) return;
    if (retry && Object.hasOwn(session.frames, index)) {
      const frames = { ...session.frames };
      delete frames[index];
      session = { ...session, frames };
      setPhotoSessionValue(session);
    }
    if (!retry && session.frames[index] !== undefined) return;
    if (session.errors.includes(index) && !retry) return;
    const requestKey = `${key}:${index}`;
    if (photoRequests.current.has(requestKey)) return;

    const controller = new AbortController();
    photoRequests.current.set(requestKey, controller);
    session = { ...session, loading: [...new Set([...session.loading, index])], errors: session.errors.filter((entry) => entry !== index) };
    setPhotoSessionValue(session);
    try {
      const response = placePhotoResponseSchema.parse(await requestJson("/api/place-photos", { placeId, index, operationId: crypto.randomUUID() }, "POST", controller.signal));
      if (response.placeId !== placeId || response.index !== index) throw new Error("The photo response did not match this place.");
      if (activePhotoKeyRef.current !== key || controller.signal.aborted) return;
      const current = photoSessionRef.current;
      if (current?.key !== key) return;
      setPhotoSessionValue({ ...current, total: response.total, frames: { ...current.frames, [index]: response.photo }, loading: current.loading.filter((entry) => entry !== index) });
    } catch {
      if (activePhotoKeyRef.current !== key || controller.signal.aborted) return;
      const current = photoSessionRef.current;
      if (current?.key === key) setPhotoSessionValue({ ...current, loading: current.loading.filter((entry) => entry !== index), errors: [...new Set([...current.errors, index])] });
    } finally {
      if (photoRequests.current.get(requestKey) === controller) photoRequests.current.delete(requestKey);
    }
  }

  function selectLocation(id: string | null) {
    if (!id) {
      activePhotoKeyRef.current = null; cancelPhotoRequests(); setPhotoSessionValue(null); setSelected(null); return;
    }
    const sourcePlaces = tab === "itinerary" ? recoveryPlaces : places;
    const sourceTrip = tab === "itinerary" ? itineraryTrip : trip;
    const place = sourcePlaces[id];
    // An extra added since the day was planned is only in the trip itself.
    const placeId = id === "hotel" ? place?.id ?? sourceTrip.hotelPlaceId : place?.id ?? (sourceTrip.stops.find((stop) => stop.id === id) ?? trip.stops.find((stop) => stop.id === id))?.placeId;
    const key = placeId ? `${trip.id}:${placeId}` : null;
    if (activePhotoKeyRef.current !== key) {
      activePhotoKeyRef.current = key;
      cancelPhotoRequests(key ?? undefined);
      const current = photoSessionRef.current;
      if (current?.key !== key) setPhotoSessionValue(key ? { key, frames: {}, loading: [], errors: [] } : null);
    }
    setSelected(id);
    if (placeId && key && canLoadPhotos) void requestPhoto(key, placeId, 0);
  }

  useEffect(() => {
    activePhotoKeyRef.current = photoKey;
    cancelPhotoRequests(photoKey ?? undefined);
    if (photoSessionRef.current?.key !== photoKey) setPhotoSessionValue(null);
  }, [photoKey]);
  const duplicatePairs = duplicateStopPairs(trip.stops);
  const stopAlternatives = alternativeGroups(trip);
  const duplicatePair = duplicatePairs.find(({ first, second }) => !duplicateReview?.ignored.includes(`${first.id}:${second.id}`));
  function mergeDuplicates() {
    if (!duplicatePair || ![duplicatePair.first.id, duplicatePair.second.id].includes(duplicateReview?.keepId ?? "")) return;
    const kept = duplicatePair.first.id === duplicateReview!.keepId ? duplicatePair.first : duplicatePair.second;
    const removed = kept === duplicatePair.first ? duplicatePair.second : duplicatePair.first;
    try {
      const stops = mergeReviewedDuplicate(trip.stops, kept.id, removed.id);
      edit({ stops });
      setPlaces((current) => { const next = { ...current }; if (!next[kept.id] && next[removed.id]) next[kept.id] = next[removed.id]; delete next[removed.id]; return next; });
      if (selected === removed.id) setSelected(kept.id);
      setDuplicateReview((current) => ({ ignored: current?.ignored ?? [], keepId: null, error: "" }));
      setNotice(`Merged duplicate visits. Kept ${kept.name} and its selected booking details.`);
    } catch (cause) { setDuplicateReview((current) => ({ ignored: current?.ignored ?? [], keepId: null, error: cause instanceof Error ? cause.message : "Could not merge these visits." })); }
  }

  function setTrip(update: Trip | ((current: Trip) => Trip)) {
    setJourney((current) => ({ ...current, cities: current.cities.map((city) => city.id === trip.id ? typeof update === "function" ? update(city) : update : city) }));
  }

  function switchCity(cityId: string) {
    if (busy || cityId === trip.id) return;
    activePhotoKeyRef.current = null; cancelPhotoRequests(); setPhotoSessionValue(null);
    cityViews.current[trip.id] = { places, result, plannedFor };
    const cached = cityViews.current[cityId];
    editVersion.current += 1; setActiveCity(cityId); setPlaces(cached?.places ?? {}); setResult(cached?.result ?? null); setPlannedFor(cached?.plannedFor ?? "");
    setDay(0); setSelected(null); setTab("places"); setView("list"); setAdding(""); setError(""); setNotice(""); setSearch(null); setLiveDay(undefined); setLiveRoute(undefined); setRecoveryOpen(false);
  }

  function openJourney(next: Journey, savedRevision = 0, saved = false) {
    activePhotoKeyRef.current = null; cancelPhotoRequests(); setPhotoSessionValue(null);
    editVersion.current += 1; cityViews.current = {};
    setJourney(next); setActiveCity(next.cities[0].id); setRevision(savedRevision); setSavedFor(saved ? JSON.stringify(next) : "");
    setResult(null); setPlaces({}); setPlannedFor(""); setSelected(null); setDay(0); setTab("places"); setView("list"); setAdding(""); setLiveDay(undefined); setLiveRoute(undefined); setRecoveryOpen(false);
    setSetup(null); setSettingsOpen(false); setSavedTrips(null); setSearch(null); setNotice(""); setError("");
  }

  function confirmDiscard() {
    return snapshot === savedFor || (journey.cities.length === 1 && !trip.city && !trip.hotel && !trip.stops.length && journey.title === "Untitled trip") || window.confirm("Replace this unsaved trip? Save or export all cities first.");
  }

  function edit(patch: Partial<Trip>) {
    editVersion.current += 1;
    setLiveDay(undefined); setLiveRoute(undefined);
    setTrip((current) => {
      const next = { ...current, ...patch };
      if (patch.stops && current.dayGroups && !("dayGroups" in patch)) {
        const retained = new Set(patch.stops.map((stop) => stop.id));
        const groups = current.dayGroups.map((group) => ({ ...group, stopIds: group.stopIds.filter((id) => retained.has(id)) })).filter((group) => group.stopIds.length);
        next.dayGroups = groups.length ? groups : undefined;
      }
      return next;
    });
    setNotice("");
  }
  // Days can grow until this city's last day reaches the next city's first; sharing that day is a transfer day.
  function changeDays(days: number) {
    if (trip.stops.some((stop) => stop.day !== null && stop.day >= days)) { setError("A place is assigned beyond these dates. Adjust its date explicitly first."); return false; }
    if (trip.dayGroups?.some((group) => group.allowedDays.some((allowed) => allowed >= days))) { setError("A day-trip group includes later days. Adjust its eligible days explicitly first."); return false; }
    const following = journey.cities[journey.cities.findIndex((city) => city.id === trip.id) + 1];
    const lastDate = trip.startDate ? tripDate({ ...trip, days }, days - 1) : "";
    if (following && lastDate && lastDate > following.startDate) { setError(`${cityName(following.city, "The next city")} starts ${shortDate(following.startDate)}, so ${cityName(trip.city, "this city")} can't end later. Move ${cityName(following.city, "it")} later first.`); return false; }
    edit({ days }); setDay((current) => Math.min(current, days - 1));
    return true;
  }
  function addDay() {
    if (!changeDays(trip.days + 1)) return;
    setDay(trip.days);
    const following = journey.cities[journey.cities.findIndex((city) => city.id === trip.id) + 1];
    if (following && trip.startDate && tripDate(trip, trip.days) === following.startDate) setNotice(`Day ${trip.days + 1} is ${shortDate(following.startDate)}, the day you move to ${cityName(following.city, "the next city")}. Set how you leave in the city settings so sightseeing ends in time.`);
  }
  function editStop(id: string, patch: Partial<Stop>) { editVersion.current += 1; setLiveDay(undefined); setLiveRoute(undefined); setTrip((current) => ({ ...current, stops: current.stops.map((stop) => stop.id === id ? { ...stop, ...patch } : stop) })); }

  async function perform(label: string, action: () => Promise<void>) {
    setBusy(label); setError(""); setNotice("");
    try { await action(); } catch (cause) { setError(cause instanceof ZodError ? cause.issues[0].message : cause instanceof Error ? cause.message : "Something went wrong."); }
    finally { setBusy(null); }
  }

  function addPlace() {
    if (!adding.trim()) return;
    if (trip.stops.length >= maxStopsPerCity) { setError(`A city can contain at most ${maxStopsPerCity} stops.`); return; }
    const stop = newStop(adding.trim());
    edit({ stops: [...trip.stops, stop] });
    setAdding(""); setSelected(stop.id);
  }

  // A place suggested for a meal the plan leaves out, pinned to its day for the next plan.
  function addMeal(gap: RoutineGap, place: NearbyPlace) {
    if (trip.stops.length >= maxStopsPerCity) { setError(`A city can contain at most ${maxStopsPerCity} stops.`); return; }
    const stop: Stop = { ...newStop(place.name), placeId: place.id, location: place.location, day: gap.day, duration: mealMinutes[gap.meal], kind: "meal", slot: gap.meal };
    edit({ stops: [...trip.stops, stop] });
    setPlaces((current) => ({ ...current, [stop.id]: { id: place.id, name: place.name, address: place.address, location: place.location, ...(place.primaryType ? { primaryType: place.primaryType } : {}), ...(place.types ? { types: place.types } : {}) } }));
    setError(""); setNotice("Added");
  }

  async function findPlaces(query: string) {
    await perform("Finding places", async () => {
      if (!canUseServices || !config.routes) throw new Error("Place search is unavailable. Check your sign-in and connections.");
      if (!query.trim()) throw new Error("Enter a hotel name or address.");
      const near = places.hotel?.location ?? trip.hotelLocation ?? trip.stops.find((stop) => stop.location)?.location;
      setMatches((await requestJson("/api/places", { query, ...(near ? { near } : {}) })).places); setHasSearched(true);
    });
  }

  function openSearch(id: string, query: string) {
    const text = `${query} ${trip.city}`.trim().slice(0, 350);
    setMatches([]); setHasSearched(false); setError(""); setSearch({ id, query: text }); void findPlaces(text);
  }

  async function confirmPlace(place: Place) {
    if (!search) return;
    const id = search.id;
    const version = editVersion.current;
    await perform("Confirming place", async () => {
      const detailed: Place = id === "hotel" ? (await requestJson("/api/places", { placeId: place.id })).place : place;
      if (version !== editVersion.current) throw new Error("The trip changed while the place was loading. Confirm the location again.");
      setPlaces((current) => ({ ...current, [id]: detailed }));
      if (id === "hotel") edit({ hotelPlaceId: detailed.id, hotelLocation: detailed.location, ...(detailed.timeZone ? { timeZone: detailed.timeZone } : {}) });
      // A confirmed airport or station takes Google's name, so what you see is what was matched.
      else if (id === "arrival" || id === "departure") { const transfer = trip[id]; if (transfer) { const { routeMinutes, ...rest } = transfer; void routeMinutes; edit({ [id]: { ...rest, placeId: detailed.id, place: detailed.name, location: detailed.location } }); } }
      else editStop(id, { placeId: detailed.id, location: detailed.location });
      setSearch(null);
    });
  }

  async function save() {
    if (!config.email) { setSettingsOpen(true); return; }
    await perform("Saving", async () => {
      const validated = journeySchema.parse(journey);
      const response = await requestJson(`/api/trips/${journey.id}`, { journey: validated, revision }, "PUT");
      setRevision(response.revision); setSavedFor(JSON.stringify(validated)); setNotice("Saved");
    });
  }

  async function generate(candidate: Trip): Promise<PlanningPreview> {
    setBusy("Planning your days");
    try {
      const version = editVersion.current;
      journeySchema.parse({ ...journey, cities: journey.cities.map((city) => city.id === trip.id ? candidate : city) });
      const validated = tripSchema.parse(candidate);
      const response: PlanningPreview = await requestJson("/api/plan", { trip: validated, operationId: crypto.randomUUID() });
      if (version !== editVersion.current) throw new Error("The trip changed while planning. Your edits were kept; generate a new route.");
      return response.status === "provisional" ? provisionalPlanSchema.parse(response) : response;
    } finally { setBusy(null); }
  }

  async function refreshTimes() {
    if (!savedPlan || busy) return;
    const controller = new AbortController();
    refreshAbort.current = controller;
    setRefreshOpen(true); setRefreshPreview(null); setBusy("Refreshing travel times"); setError(""); setNotice("");
    const version = editVersion.current;
    try {
      const validated = tripSchema.parse(trip);
      const response: PlanResult = await requestJson("/api/plan", { trip: validated, plan: savedPlan, mode: "refresh", operationId: crypto.randomUUID() }, "POST", controller.signal);
      if (controller.signal.aborted) return;
      if (version !== editVersion.current) throw new Error("The trip changed during refresh. Your saved itinerary was kept.");
      if (!response.verified || validateSchedule(validated, response.schedule, undefined, response.places).length) throw new Error("Refreshed routes did not pass itinerary validation. Your saved plan was kept.");
      const order = response.schedule.days.map(({ day, visits }) => ({ day, stopIds: visits.map((visit) => visit.stopId) })).sort((left, right) => left.day - right.day);
      if (JSON.stringify(order) !== JSON.stringify([...savedPlan.days].sort((left, right) => left.day - right.day)) || JSON.stringify(response.schedule.omitted) !== JSON.stringify(savedPlan.omitted)) throw new Error("Refresh changed saved days, order or omissions. Your saved plan was kept.");
      persistedPlan(response.schedule, validated, withSparePlaces(response.places, validated, places));
      setRefreshPreview({ result: response, trip: validated, tripKey: planningKey(trip), planKey: JSON.stringify(savedPlan) });
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Travel-time refresh failed. Your saved plan was kept.");
    } finally {
      if (refreshAbort.current === controller) { refreshAbort.current = null; setBusy(null); }
    }
  }

  // A card can also keep files from the chat with bookings, as tickets. Those are uploaded after the trip changes; if one
  // fails, the trip goes back and the tickets already added are deleted, so nothing is left half done.
  async function applyAssistant(operations: Operation[], files: ChatFile[]): Promise<ApplyOutcome> {
    if (busy) return { ok: false, error: `Wait for “${busy}” to finish, then apply.` };
    const outcome = applyOperations(journey, operations, Temporal.Now.instant(), files);
    if (outcome.errors.length) return { ok: false, error: `${outcome.errors[0]} Ask again for a fresh suggestion.` };
    const targets = ticketTargets(journey, operations);
    if (targets.length && !ticketsSaved) return { ok: false, error: "Save the trip before adding tickets." };
    const before = journey;
    const after = JSON.stringify(outcome.journey);
    const changed = after !== snapshot;
    if (changed) {
      editVersion.current += 1; setLiveDay(undefined); setLiveRoute(undefined); setNotice("");
      setJourney(outcome.journey);
    }
    const added: Ticket[] = [];
    try {
      for (const target of targets) added.push(await uploadTicket(before.id, target.place, files.find((file) => file.id === target.file)!.file));
    } catch (cause) {
      await Promise.allSettled(added.map((ticket) => deleteTicket(before.id, ticket.id)));
      if (changed) setJourney((current) => JSON.stringify(current) === after ? before : current);
      return { ok: false, error: cause instanceof Error ? cause.message : "Couldn't add the ticket." };
    }
    if (added.length) setTickets((current) => ({ tripId: before.id, list: [...(current.tripId === before.id ? current.list : []), ...added] }));
    const token = crypto.randomUUID();
    assistantUndo.current.set(token, { before, after, changed, tickets: added.map((ticket) => ticket.id) });
    return { ok: true, token, stale: outcome.staleCities.map((id) => ({ id, city: outcome.journey.cities.find((city) => city.id === id)?.city ?? "this city" })) };
  }

  async function undoAssistant(token: string) {
    const entry = assistantUndo.current.get(token);
    if (!entry || (entry.changed && entry.after !== snapshot)) return "The trip has changed since, so this can't be undone here. Change it back in the editor.";
    if (entry.changed) {
      if (!entry.before.cities.some((city) => city.id === activeCity)) switchCity(entry.before.cities[0].id);
      editVersion.current += 1; setLiveDay(undefined); setLiveRoute(undefined);
      setJourney(entry.before);
    }
    assistantUndo.current.delete(token);
    const deleted: string[] = [];
    try { for (const id of entry.tickets) { await deleteTicket(entry.before.id, id); deleted.push(id); } }
    catch (cause) { return cause instanceof Error ? cause.message : "Couldn't delete the ticket."; }
    finally { if (deleted.length) setTickets((current) => ({ ...current, list: current.list.filter((ticket) => !deleted.includes(ticket.id)) })); }
    return null;
  }

  // Replanning from the assistant opens the usual Plan my days preview, after leaving trip mode if it is open.
  function openReplan(cityId: string) {
    if (busy || !journey.cities.some((city) => city.id === cityId)) return;
    if (cityId !== trip.id) switchCity(cityId);
    setPlanningOpen(true);
  }
  function replanFromAssistant(cityId: string) {
    if (tripMode) { replanAfterTrip.current = cityId; setTripExit((count) => count + 1); } else openReplan(cityId);
  }

  function leaveTripMode() {
    const pending = replanAfterTrip.current;
    replanAfterTrip.current = null;
    if (pending) openReplan(pending);
  }
  // `add` is a place to fit into the day, from spare time in trip mode.
  function adjustToday(cityId: string, targetDay: number, add?: string) {
    if (cityId !== trip.id) switchCity(cityId);
    setDay(targetDay); setTab("itinerary"); setRecoveryAdd(add); setRecoveryOpen(true);
  }
  // In the iPhone app trip mode is native. It gets the trip as a snapshot and calls back here to record progress, so this
  // page stays the only place that saves the trip.
  const nativeSnapshot = () => nativeTripMode(journey, Temporal.Now.instant(), { start: { cityId: trip.id, day }, canTrack: true, photos: canLoadPhotos, tickets: tripTickets, forecasts, swap: canSwap });
  const ticketField = (place: TicketPlace) => ticketsSaved && <Tickets tripId={journey.id} place={place} tickets={ticketsFor(tripTickets, place)}
    onAdd={(ticket) => setTickets((current) => ({ tripId: ticket.tripId, list: [...(current.tripId === ticket.tripId ? current.list : []), ticket] }))}
    onRemove={(id) => setTickets((current) => ({ ...current, list: current.list.filter((ticket) => ticket.id !== id) }))} />;
  function openTripMode() {
    if (!inApp()) { setTripMode(true); return; }
    nativeOpen.current = true;
    postToApp("travellerTripMode", { type: "open", snapshot: nativeSnapshot() });
  }

  // Rain on an outdoor visit: the agent opens on that day with the swap asked for, not yet sent.
  function swapVisit(cityId: string, targetDay: number, stopId: string) {
    const city = journey.cities.find((entry) => entry.id === cityId);
    const snapshot = journey.plans[cityId]?.snapshot;
    const planned = snapshot?.trip ?? city;
    const stop = planned?.stops.find((entry) => entry.id === stopId);
    if (!city || !planned || !stop) return;
    const visit = snapshot?.schedule.days.find((entry) => entry.day === targetDay)?.visits.find((entry) => entry.stopId === stopId);
    let chance: number | undefined;
    try { if (visit) chance = rainWarningFor(forecasts[cityId], planned, stop, snapshot?.places[stopId], instantForMinute(planned, targetDay, visit.start).epochMilliseconds, instantForMinute(planned, targetDay, visit.end).epochMilliseconds); } catch { chance = undefined; }
    if (cityId !== trip.id) switchCity(cityId);
    setDay(targetDay); setTab("itinerary");
    assistant.current?.prefill(swapPrompt(stop.name, `Day ${targetDay + 1}${journey.cities.length > 1 ? ` in ${city.city}` : ""}`, chance));
  }

  // A planning failure goes to the assistant as the traveller's own message, once the dialog is out of the way.
  function askAssistant(problem: string) {
    setPlanningOpen(false);
    assistant.current?.ask(`Plan my days failed for ${trip.city}: ${problem.slice(0, 1700)}\nSuggest the smallest changes that fix this.`);
  }

  function loadSaved(entry: SavedTrip) {
    if (!confirmDiscard()) return false;
    openJourney(journeySchema.parse(asJourney(entry.data, entry.plan)), entry.revision, true);
    setNotice("Trip loaded. Saved routes are not a live travel check.");
    return true;
  }

  // A city's draft plan: each verified suggestion from Plan my days, kept until it is used, discarded or replaced. The
  // accepted plan stays in use meanwhile.
  const draft = journey.drafts?.[trip.id];
  function saveDraft(candidate: Trip, response: PlanResult) {
    let next: PlanDraft;
    // A suggestion that can't be kept is still shown in the dialog; it just isn't saved as a draft.
    try { next = newDraft(trip, persistedPlan(response.schedule, candidate, withSparePlaces(response.places, candidate, places))); } catch { return; }
    setJourney((current) => ({ ...current, drafts: { ...current.drafts, [trip.id]: next } }));
  }
  // The suggestion on screen, to copy or print before it is used.
  function draftFor(candidate: Trip, response: PlanResult): PlanDraft {
    return { createdAt: new Date().toISOString(), base: draftBase(trip), plan: persistedPlan(response.schedule, candidate, withSparePlaces(response.places, candidate, places)) };
  }
  function draftText(plan: PlanDraft) { return itineraryText(draftExport(journey, trip.id, plan)); }
  function printDraft(plan: PlanDraft) {
    const data = draftExport(journey, trip.id, plan);
    openPrintable(itineraryHtml(data), itineraryHtml(data, false), exportFilename({ ...data, title: `${journey.title} ${trip.city} draft` }, "html"));
  }
  function acceptDraft() {
    const snapshot = draft?.plan.snapshot;
    if (!draft || !snapshot) return;
    if (!draftCurrent(draft, trip)) { setDraftError(`${trip.city} changed since this draft. Replan to make a new one.`); return; }
    try {
      const candidate = acceptedDraftTrip(trip, snapshot.trip);
      journeySchema.parse({ ...journey, cities: journey.cities.map((city) => city.id === trip.id ? candidate : city) });
      if (validateSchedule(candidate, snapshot.schedule, undefined, snapshot.places).length) throw new Error("This draft no longer fits the trip. Replan to make a new one.");
      const kept = withSparePlaces(snapshot.places, candidate, places);
      const accepted = persistedPlan(snapshot.schedule, candidate, kept);
      editVersion.current += 1; setTrip(candidate);
      setResult({ schedule: snapshot.schedule, places: kept, verified: true }); setPlaces(kept); setPlannedFor(planningKey(candidate, plannedStopIds(snapshot.schedule.days), snapshot.schedule.omitted)); setTab("itinerary"); setDay(0);
      setJourney((current) => withoutDraft({ ...current, plans: { ...current.plans, [trip.id]: accepted } }, trip.id));
      setDraftOpen(false); setDraftError(""); setError(""); setNotice("Itinerary updated. Check venue hours and ticket conditions before departure.");
    } catch (cause) { setDraftError(cause instanceof ZodError ? cause.issues[0].message : cause instanceof Error ? cause.message : "Couldn't use this draft."); }
  }

  function download() {
    void saveFile(JSON.stringify({ journey, ...(journey.cities.length === 1 ? { trip: { ...trip, title: journey.title }, plan: savedPlan } : {}) }, null, 2), "application/json", "traveller-trip.json");
  }

  return <div className="app-shell">
    <header className="app-header">
      <Link className="brand" href="/" aria-label="Traveller home"><span className="brand-mark"><Compass size={23} /></span>traveller<span className="brand-dot">.</span></Link>
      <nav aria-label="Main navigation"><button className="nav-button active" aria-label="My trips" title="My trips" disabled={Boolean(busy)} onClick={() => void perform("Loading trips", async () => {
        if (!canUseServices) { setSettingsOpen(true); return; }
        const list: SavedTrip[] = (await requestJson("/api/trips", undefined, "GET")).trips;
        setShared((current) => ({ ...current, ...Object.fromEntries(list.map((entry) => [entry.data.id, Boolean(entry.shared)])) }));
        setSavedTrips(list);
      })}><FolderOpen size={17} /><span>My trips</span></button><button className="nav-button new-trip-trigger" aria-label="New trip" title="New trip" disabled={Boolean(busy)} onClick={() => setSetup("new")}><Plus size={17} /><span>New trip</span></button>{config.email && <Link className="nav-button" href="/shared" title="Trips shared for viewing"><Eye size={17} /><span>Shared</span></Link>}<Link className="nav-button" href="/reel" title="Travel reel"><Clapperboard size={17} /><span>Reel</span></Link></nav>
      <div className="header-actions"><button className="icon-button" title="Connections and settings" aria-label="Connections and settings" onClick={() => setSettingsOpen(true)}><Settings2 size={18} /></button><span className="header-divider" />{config.email ? <button className="account-button" title={config.email} onClick={() => void signOut()}><span className="avatar">{config.email[0].toUpperCase()}</span><span>Sign out</span></button> : <button className="button secondary small" onClick={() => config.auth ? void signIn("google") : setSettingsOpen(true)}><UserRound size={15} />Sign in</button>}</div>
    </header>

    <main className="planner-main">
      <section className="trip-heading">
        <div className="trip-identity"><span className="eyebrow">{journey.cities.length > 1 ? "MULTI-CITY TRIP" : "CITY ITINERARY"}</span><input className="trip-title" aria-label="Trip name" value={journey.title} maxLength={150} onChange={(event) => setJourney((current) => ({ ...current, title: event.target.value }))} /><div className="trip-meta"><span><MapPin size={13} />{journey.cities.length > 1 ? `${journey.cities.length} cities` : trip.city || "Choose a city"}</span><span><CalendarDays size={13} />{journey.cities.reduce((sum, city) => sum + city.days, 0)} city days</span><span className={`save-state ${snapshot === savedFor ? "saved" : saveBlocker ? "blocked" : ""}`} title={saveBlocker}>{snapshot === savedFor ? "Saved" : saveBlocker ? "Not saved" : "Unsaved draft"}</span></div></div>
        <div className="trip-actions">{recapReady && <button className="icon-button" title="Recap" aria-label="Trip recap" onClick={() => setRecapOpen(true)}><BookOpen size={18} /></button>}<button className="icon-button" title="Download trip backup" aria-label="Download trip backup" onClick={download}><Download size={18} /></button><ExportMenu journey={journey} />{canUseServices && <ShareTrip tripId={journey.id} shared={Boolean(shared[journey.id])} disabled={Boolean(busy) || revision === 0} onChange={(value) => setShared((current) => ({ ...current, [journey.id]: value }))} />}<button className="button secondary" disabled={Boolean(busy)} onClick={() => void save()}><Save size={16} /><span>Save trip</span></button><button className="button primary" disabled={Boolean(busy) || !trip.stops.length} onClick={() => setPlanningOpen(true)}>{busy === "Planning your days" ? <LoaderCircle size={16} className="spin" /> : <Route size={16} />}<span>{busy === "Planning your days" ? "Planning..." : "Plan my days"}</span></button></div>
      </section>

      {saveBlocker && <div className="banner warning" role="status"><span>Not saved: {saveBlocker}</span></div>}
      {(error || notice) && <div className={`banner ${error ? "error" : "success"}`} role={error ? "alert" : "status"}><span>{error || notice}</span><button className="icon-button" aria-label="Dismiss message" onClick={() => { setError(""); setNotice(""); }}><X size={16} /></button></div>}

      <div className="journey-cities"><div className="city-tabs" aria-label="Trip cities">{journey.cities.map((city) => <button key={city.id} disabled={Boolean(busy)} aria-pressed={trip.id === city.id} onClick={() => switchCity(city.id)}><MapPin size={15} /><span><strong>{city.city || "First city"}</strong><small>{city.startDate} to {tripDate(city, city.days - 1)}</small></span></button>)}</div><div className="row"><button className="text-button" disabled={Boolean(busy) || journey.cities.length >= 10} onClick={() => setSetup(journey.cities.length === 1 && !trip.city.trim() ? "new" : "add")}><Plus size={15} />Add cities</button>{journey.cities.length > 1 && <button className="icon-button danger" title="Remove current city" aria-label="Remove current city" disabled={Boolean(busy)} onClick={() => {
        if (!window.confirm(`Remove ${trip.city} and its places from this trip?`)) return;
        const nextCity = journey.cities.find((city) => city.id !== trip.id)!; switchCity(nextCity.id);
        setJourney((current) => { const plans = { ...current.plans }; const execution = { ...current.execution }; const journal = { ...current.journal }; const transport = { ...current.transport }; delete plans[trip.id]; delete execution[trip.id]; delete journal[trip.id]; delete transport[trip.id]; return withoutDraft({ ...current, cities: current.cities.filter((city) => city.id !== trip.id), plans, execution, journal, transport }, trip.id); });
        delete cityViews.current[trip.id];
      }}><Trash2 size={15} /></button>}</div></div>

      <div className="workspace-toolbar"><div className="day-tabs" aria-label="Sightseeing day" ref={dayTabs}>{Array.from({ length: trip.days }, (_, index) => <button key={index} aria-pressed={day === index} onClick={() => setDay(index)}><span>Day {index + 1}</span><small>{trip.startDate ? shortDate(tripDate(trip, index)) : ""}{trip.startDate && forecasts[trip.id]?.days[tripDate(trip, index)] && <WeatherBadge weather={forecasts[trip.id].days[tripDate(trip, index)]} />}</small></button>)}{trip.days < 7 && <button className="add-day" aria-label="Add a day" title={trip.startDate ? `Add ${shortDate(tripDate(trip, trip.days))}` : "Add a day"} disabled={Boolean(busy)} onClick={addDay}><span><Plus size={14} />Add day</span></button>}</div><div className="toolbar-right">{tripModeReady && <button className="button secondary small trip-mode-button" onClick={() => setTripMode(true)}><Navigation size={15} />Trip mode</button>}<span className="quiet desktop-only">{trip.stops.length} places · {trip.stops.filter((stop) => stop.fixedTime).length} bookings</span><div className="segmented mobile-tabs"><button aria-pressed={view === "list"} onClick={() => setView("list")}><List size={16} />List</button><button aria-pressed={view === "map"} onClick={() => setView("map")}><Map size={16} />Map</button></div></div></div>

      <div className={`workspace mobile-view-${view}`}>
        <section className="planning-panel" aria-label="Trip editor">
          <details className="trip-settings" open>
            <summary><span><Settings2 size={16} />City details</span><ChevronDown size={16} /></summary>
            <div className="settings-content">
              <datalist id="editor-city-presets">{popularCities.map((city) => <option key={city.name} value={`${city.name}, ${city.country}`} />)}</datalist>
              <label className="field">City<input value={trip.city} list="editor-city-presets" maxLength={150} placeholder="e.g. Paris, France" onChange={(event) => {
                const preset = cityPreset(event.target.value);
                edit({ city: event.target.value, hotelPlaceId: null, hotelLocation: undefined, stops: trip.stops.map((stop) => ({ ...stop, placeId: null, location: undefined })), ...(preset ? { timeZone: preset.timeZone } : {}) }); setPlaces({});
              }} /></label>
              <label className="field">Hotel or starting point<div className="input-with-action"><Hotel size={15} /><input value={trip.hotel} maxLength={200} placeholder="Hotel name or address" onChange={(event) => { edit({ hotel: event.target.value, hotelPlaceId: null, hotelLocation: undefined }); setPlaces((current) => { const next = { ...current }; delete next.hotel; return next; }); }} /><button title="Find hotel on map" aria-label="Find hotel on map" disabled={!trip.hotel.trim() || Boolean(busy)} onClick={() => openSearch("hotel", trip.hotel)}>{trip.hotelPlaceId ? <Check size={17} /> : <Search size={17} />}</button></div></label>
              {places.hotel && <div className="confirmed-hotel"><Check size={14} /><span><strong>{places.hotel.name}</strong><small>{places.hotel.address}</small></span></div>}
              <div className="form-grid"><label className="field">Start date<input type="date" value={trip.startDate} onChange={(event) => {
                if (!event.target.value) return;
                try { edit(changeStartDate(trip, event.target.value)); } catch (cause) { setError(cause instanceof Error ? cause.message : "Check booked dates."); }
              }} /></label><label className="field">Days<select value={trip.days} onChange={(event) => changeDays(Number(event.target.value))}>{Array.from({ length: 7 }, (_, index) => <option key={index} value={index + 1}>{index + 1} {index === 0 ? "day" : "days"}</option>)}</select></label></div>
              <div className="form-grid"><label className="field">Day starts<input type="time" value={trip.dailyStart} onChange={(event) => edit({ dailyStart: event.target.value })} /></label><label className="field">Sightseeing ends<input type="time" value={trip.dailyEnd} onChange={(event) => edit({ dailyEnd: event.target.value })} /></label></div>
              <p className="quiet">The last visit ends by this time; getting back to the hotel may take up to {hotelReturnAllowance / 60} hours longer.</p>
              <label className="field">City timezone<input value={trip.timeZone} maxLength={100} placeholder="Europe/Paris" onChange={(event) => edit({ timeZone: event.target.value })} /></label>
              <label className="checkbox"><input type="checkbox" checked={trip.returnToHotel} onChange={(event) => edit({ returnToHotel: event.target.checked })} />Return to hotel each day</label>
              <TransferFields trip={trip} kind="arrival" onChange={(arrival) => edit({ arrival })} onFind={busy ? undefined : () => openSearch("arrival", trip.arrival?.place ?? "")}>{ticketField({ cityId: trip.id, target: "arrival", stopId: null })}</TransferFields>
              <TransferFields trip={trip} kind="departure" onChange={(departure) => edit({ departure })} onFind={busy ? undefined : () => openSearch("departure", trip.departure?.place ?? "")}>{ticketField({ cityId: trip.id, target: "departure", stopId: null })}</TransferFields>
              <fieldset className="transfer-fields"><legend>Getting around</legend>
                <div className="form-grid"><label className="field">Transport app<input value={appSetting.name} maxLength={60} placeholder={suggestedApp?.name ?? "App name"} onChange={(event) => editTransitApp({ name: event.target.value })} /></label><label className="field">App link<input type="url" value={appSetting.url} maxLength={500} placeholder={suggestedApp?.url ?? "https://"} onChange={(event) => editTransitApp({ url: event.target.value })} /></label></div>
                <TransportCardFields city={trip.city} card={journey.transport?.[trip.id]?.card} entries={journey.transport?.[trip.id]?.entries?.length ?? 0} onChange={editTransportCard} />
              </fieldset>
            </div>
          </details>

          <div className="section-tabs"><button className={tab === "places" ? "active" : ""} onClick={() => setTab("places")}>Places <span>{trip.stops.length}</span></button><button className={tab === "itinerary" ? "active" : ""} onClick={() => setTab("itinerary")}>Itinerary {result && <span>{plannedCount}</span>}</button><button className="text-button import-trigger" onClick={() => setImportOpen(true)}><FileInput size={15} />Import</button></div>

          {tab === "places" ? <div className="places-editor">
            {duplicateReview && <Dialog title="Review duplicate places" onClose={() => setDuplicateReview(null)}>
              {duplicateReview.error && <p className="notice error" role="alert">{duplicateReview.error}</p>}
              {duplicatePair ? <>
                <p className="notice">{duplicatePair.match}</p>
                <fieldset className="duplicate-options"><legend>Visit details to keep</legend>{[duplicatePair.first, duplicatePair.second].map((stop) => <div className="duplicate-option" key={stop.id}>
                  <label className="checkbox"><input type="radio" name="keep-duplicate" aria-label={`Keep ${stop.name}, visit ${trip.stops.findIndex((entry) => entry.id === stop.id) + 1}`} checked={duplicateReview.keepId === stop.id} onChange={() => setDuplicateReview((current) => ({ ignored: current?.ignored ?? [], keepId: stop.id, error: "" }))} /><strong>{stop.name}</strong></label>
                  <dl><dt>Date</dt><dd>{stop.day === null ? "Flexible" : tripDate(trip, stop.day)}</dd><dt>Booked time</dt><dd>{stop.fixedTime ?? "None"}</dd><dt>Duration</dt><dd>{stop.duration} min</dd><dt>Arrival buffer</dt><dd>{stop.buffer} min</dd><dt>Visit</dt><dd>{stop.optional ? "Optional" : "Required"}, priority {stop.priority}</dd><dt>Transport</dt><dd>{stop.mode === "AUTO" ? "City default" : stop.mode === "WALK" ? "Walking" : "Public transit"}</dd><dt>Location</dt><dd>{stop.placeId ? "Confirmed" : "Not confirmed"}</dd></dl>
                  {stop.source && <blockquote>{stop.source}</blockquote>}
                  {stop.sourceUrl && <a className="source-link" href={stop.sourceUrl} target="_blank" rel="noopener noreferrer"><ArrowUpRight size={14} />Source link</a>}
                </div>)}</fieldset>
                <p className="notice warning">After merging: one visit with the selected date, time, duration and settings. Both source notes retained. The other visit is removed.</p>
                <div className="dialog-actions"><button className="button secondary" onClick={() => setDuplicateReview((current) => ({ ignored: [...current!.ignored, `${duplicatePair.first.id}:${duplicatePair.second.id}`], keepId: null, error: "" }))}>Keep both visits</button><button className="button primary" disabled={![duplicatePair.first.id, duplicatePair.second.id].includes(duplicateReview.keepId ?? "")} onClick={mergeDuplicates}><Check size={16} />Merge visits</button></div>
              </> : <><p className="notice" role="status">No more duplicate pairs to review.</p><div className="dialog-actions"><button className="button primary" onClick={() => setDuplicateReview(null)}>Done</button></div></>}
            </Dialog>}
            <form className="add-place" onSubmit={(event) => { event.preventDefault(); addPlace(); }}><MapPin size={17} /><input aria-label="New place name" placeholder="Add a place to visit" value={adding} maxLength={200} onChange={(event) => setAdding(event.target.value)} /><button type="submit" className="icon-button" aria-label="Add place" title="Add place" disabled={!adding.trim() || trip.stops.length >= maxStopsPerCity}><Plus size={20} /></button></form>
            {duplicatePairs.length > 0 && <button className="button secondary small" onClick={() => setDuplicateReview({ ignored: [], keepId: null, error: "" })}><Search size={15} />Review duplicates ({duplicatePairs.length})</button>}
            {!trip.stops.length && <div className="empty-stops"><span className="empty-icon"><MapPin size={24} strokeWidth={1.4} /></span><h2>No places yet</h2><button className="button secondary" onClick={() => setImportOpen(true)}><FileInput size={16} />Import itinerary</button></div>}
            <div className="stop-list">{trip.stops.map((stop, index) => <article key={stop.id} className={`stop-item ${selected === stop.id ? "selected" : ""}`}>
              <button className="stop-summary" aria-expanded={selected === stop.id} onClick={() => selectLocation(selected === stop.id ? null : stop.id)}><span className={`stop-number ${stop.fixedTime ? "booked" : ""}`}>{index + 1}</span><span className="stop-heading"><strong>{stop.name}{isMustSee(stop) && <Star size={12} className="must-see-icon" role="img" aria-label="Must-see" />}</strong><span>{stop.duration} min <span className="dot-separator">·</span> {stop.day === null ? "Flexible day" : `Day ${stop.day + 1}`}{stop.fixedTime && `, ${stop.fixedTime}`}{stop.spare && " · Spare time"}</span></span><span className="stop-statuses">{stop.fixedTime && <span className="booking-status" role="img" aria-label="Booked appointment" title="Fixed booking date and time"><LockKeyhole size={16} className="booking-icon" /></span>}<span className="location-status" role="img" aria-label={stop.placeId ? "Location confirmed on map" : "Location not confirmed on map"} title={stop.placeId ? "Location confirmed on map" : "Location not confirmed on map"}>{stop.placeId ? <Check size={16} className="confirmed-icon" /> : <MapPinOff size={16} className="unconfirmed-icon" />}</span></span><ChevronDown size={14} /></button>
              {selected === stop.id && <div className="stop-details">
                <PlacePhotos key={photoKey ?? stop.id} placeName={stop.name} variant="carousel" total={activePhotoSession?.total} frames={photoFrames} loading={photoLoading} errors={photoErrors} disabledMessage={photoDisabledMessage} onRequest={(index) => { if (photoKey && photoPlaceId) void requestPhoto(photoKey, photoPlaceId, index); }} onRetry={(index) => { if (photoKey && photoPlaceId) void requestPhoto(photoKey, photoPlaceId, index, true); }} />
                <label className="field">Place name<input value={stop.name} maxLength={200} onChange={(event) => { editStop(stop.id, { name: event.target.value, placeId: null, location: undefined }); setPlaces((current) => { const next = { ...current }; delete next[stop.id]; return next; }); }} /></label>
                <button className="text-button" disabled={Boolean(busy)} onClick={() => openSearch(stop.id, stop.name)}>{stop.placeId ? <Check size={14} /> : <Search size={14} />}{stop.placeId ? "Place confirmed · change" : "Confirm place on map"}</button>
                <div className="form-grid"><label className="field">Visit minutes<input type="number" min={5} max={480} step={5} value={stop.duration} onChange={(event) => editStop(stop.id, { duration: Number(event.target.value) })} /></label><label className="field">Assigned day<select value={stop.day ?? ""} onChange={(event) => editStop(stop.id, { day: event.target.value === "" ? null : Number(event.target.value), ...(event.target.value === "" ? { fixedTime: null } : {}) })}><option value="">Flexible</option>{Array.from({ length: trip.days }, (_, dayIndex) => <option key={dayIndex} value={dayIndex}>Day {dayIndex + 1}</option>)}</select></label></div>
                <VisitTimingFields trip={trip} stop={stop} place={places[stop.id]} groups={stopAlternatives} onChange={(patch) => editStop(stop.id, patch)} />
                <label className="checkbox"><input type="checkbox" checked={Boolean(stop.fixedTime)} onChange={(event) => editStop(stop.id, event.target.checked ? { fixedTime: "10:00", day: stop.day ?? day, optional: false, spare: undefined } : { fixedTime: null })} /><LockKeyhole size={13} />Fixed booking</label>
                {stop.fixedTime && <div className="form-grid"><label className="field">Booked time<input type="time" value={stop.fixedTime} onChange={(event) => editStop(stop.id, { fixedTime: event.target.value || null })} /></label><label className="field">Arrival buffer (min)<input type="number" min={0} max={120} value={stop.buffer} onChange={(event) => editStop(stop.id, { buffer: Number(event.target.value) })} /></label></div>}
                <label className="field">Transport<select value={stop.mode} onChange={(event) => editStop(stop.id, { mode: event.target.value as Stop["mode"] })}><option value="AUTO">Walking or public transit</option><option value="WALK">Walking only</option><option value="TRANSIT">Public transit</option></select></label>
                <label className="checkbox"><input type="checkbox" checked={stop.optional} disabled={Boolean(stop.fixedTime)} onChange={(event) => editStop(stop.id, event.target.checked ? { optional: true } : { optional: false, spare: undefined })} />Optional if the day is full</label>
                <label className="checkbox" title="Never planned, but a coffee place may make up 2 coffees a day; offered in trip mode when you have extra time"><input type="checkbox" checked={Boolean(stop.spare)} disabled={Boolean(stop.fixedTime)} onChange={(event) => editStop(stop.id, event.target.checked ? { spare: true, optional: true } : { spare: undefined })} />Spare time only</label>
                <label className="checkbox" title="Kept before other optional places when a day is full, and shortened last"><input type="checkbox" checked={isMustSee(stop)} onChange={(event) => editStop(stop.id, { priority: event.target.checked ? mustSeePriority : 1 })} /><Star size={13} />Must-see</label>
                <label className="field">Notes<textarea rows={2} maxLength={500} placeholder="Anything to remember about this place" value={stop.note ?? ""} onChange={(event) => editStop(stop.id, { note: event.target.value || undefined })} /></label>
                <PlaceAboutFields about={stop.about} onChange={(about) => editStop(stop.id, { about })} />
                {ticketField({ cityId: trip.id, target: "stop", stopId: stop.id })}
                {stop.source && !aboutLines(stop.about).length && <blockquote>{stop.source}</blockquote>}
                {stop.sourceUrl && <a className="source-link" href={stop.sourceUrl} target="_blank" rel="noopener noreferrer"><ArrowUpRight size={14} />Source link</a>}
                <div className="stop-detail-actions"><div className="row">{[-1, 1].map((direction) => <button key={direction} className="icon-button" aria-label={direction < 0 ? "Move place up" : "Move place down"} title={direction < 0 ? "Move up" : "Move down"} disabled={index + direction < 0 || index + direction >= trip.stops.length} onClick={() => { const next = [...trip.stops]; [next[index], next[index + direction]] = [next[index + direction], next[index]]; edit({ stops: next }); }}>{direction < 0 ? <ArrowUp size={15} /> : <ArrowDown size={15} />}</button>)}</div><button className="text-button danger" onClick={() => { edit({ stops: trip.stops.filter((entry) => entry.id !== stop.id) }); setPlaces((current) => { const next = { ...current }; delete next[stop.id]; return next; }); }}><Trash2 size={14} />Remove</button></div>
              </div>}
            </article>)}</div>
            {!!trip.stops.length && <p className="list-footnote"><LockKeyhole size={12} />{trip.stops.filter((stop) => stop.fixedTime).length} fixed bookings <span>·</span> {trip.stops.filter((stop) => !stop.placeId).length} places to confirm</p>}
          </div> : <div className="itinerary-content">
            {(isToday || execution) && <section className="today-summary"><div className="recovery-toolbar"><strong>{isToday ? "Today" : "Day progress"} · {execution?.completed.length ?? 0} completed</strong>{isToday && dayStopIds && <button className="button secondary small" disabled={Boolean(busy)} onClick={() => setRecoveryOpen(true)}><Route size={15} />Today</button>}</div>{execution?.completed.map((visit) => <p className="recovery-fact" key={visit.stopId}><Check size={14} />{trip.stops.find((stop) => stop.id === visit.stopId)?.name ?? "Removed visit"} · Actual {formatActual(visit.start)} - {formatActual(visit.end)}</p>)}{[...progress.skipped, ...(progress.remaining?.skipped ?? [])].map((id) => <p className="recovery-fact" key={id}>{trip.stops.find((stop) => stop.id === id)?.name ?? "Removed visit"} · {progress.missedBookings.includes(id) ? "Missed booking" : "Skipped today"}</p>)}{checkedDay && <p className="quiet">Checked with Google at {new Date(checkedDay.checkedAt).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", timeZone: trip.timeZone })}</p>}</section>}
            {checkedRoute && <div className="notice"><strong>Selected next route</strong><p>{checkedRoute.edge.mode === "WALK" ? "Walk" : "Transit"} · {checkedRoute.edge.minutes} min · {trip.stops.find((stop) => stop.id === checkedRoute.edge.to)?.name ?? trip.hotel}</p><span className="quiet">Checked with Google at {new Date(checkedRoute.checkedAt).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", timeZone: trip.timeZone })}; remaining travel is not refreshed.</span></div>}
            {draft?.plan.snapshot && <div className="notice draft-bar" role="status"><strong>Draft plan{draftCurrent(draft, trip) ? "" : " · out of date"}</strong><button className="button secondary small" disabled={Boolean(busy)} onClick={() => { setDraftError(""); setDraftOpen(true); }}><Eye size={15} />Review</button></div>}
            {stale && <p className="notice warning">This itinerary is out of date. Plan again after your changes.</p>}
            {!currentDay ? <div className="empty-stops"><span className="empty-icon"><Route size={25} /></span><h2>{execution ? "Remaining today" : stale ? "Schedule needs refresh" : savedPlan ? "Saved itinerary" : "No itinerary yet"}</h2>{dayStopIds ? <ol className="saved-order">{remainingIds(dayStopIds, progress).map((id) => <li key={id}>{trip.stops.find((stop) => stop.id === id)?.name ?? "Removed stop"}{progress.remaining?.durations[id] ? ` · ${progress.remaining.durations[id]} min` : ""}</li>)}</ol> : stale && <p>Your saved itinerary is unchanged.</p>}{execution ? <p className="quiet">Travel times need refreshing.</p> : <button className="button primary" disabled={!trip.stops.length || Boolean(busy)} onClick={() => savedPlan ? void refreshTimes() : setPlanningOpen(true)}><Route size={16} />{savedPlan ? "Refresh travel times" : "Plan my days"}</button>}</div> : <>
              {!checkedDay && (savedRecovery || savedPlan?.snapshot) && <div className="notice"><strong>Saved {savedRecovery ? "day plan" : "itinerary"} · {currentDay.date} · {itineraryTrip.timeZone}</strong><p>Routes generated {savedRecovery?.checkedAt ?? savedPlan?.snapshot?.schedule.generatedAt}. Not a live travel check.</p>{!execution && <button className="button secondary small" disabled={Boolean(busy)} onClick={() => void refreshTimes()}><Route size={15} />Refresh travel times</button>}</div>}
              {passTip && !checkedDay && !stale && <p className="pass-advice"><TicketPercent size={14} />{passTip}</p>}
              {day === 0 && itineraryTrip.arrival && !recoveryOrigin && <TransferLine trip={itineraryTrip} kind="arrival" />}
              {day === 0 && currentDay.arrivalLeg && !recoveryOrigin && <LegDetails edge={currentDay.arrivalLeg} places={recoveryPlaces} app={cityApp} />}
              <div className="itinerary-start"><span className="hotel-marker small"><Hotel size={15} /></span><div><strong>{recoveryOrigin ? recoveryOrigin.location ? "Current device location" : recoveryOrigin.id === "hotel" ? itineraryTrip.hotel : itineraryTrip.stops.find((stop) => stop.id === recoveryOrigin.id)?.name : itineraryTrip.hotel}</strong><span>Depart {checkedDay || savedRecovery ? new Date(checkedDay?.departureAt ?? savedRecovery!.departureAt).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", timeZone: itineraryTrip.timeZone }) : formatMinute(itineraryTrip, day, currentDay.visits[0] ? Math.min(dayStart(itineraryTrip, day), currentDay.visits[0].start - currentDay.visits[0].leg.minutes) : dayStart(itineraryTrip, day))}</span></div></div>
              {mealGaps.filter((gap) => gap.after === null).map(mealRow)}
              {currentDay?.visits.map((visit, index) => {
                const stop = itineraryTrip.stops.find((entry) => entry.id === visit.stopId);
                if (!stop) return null;
                const alternatives = stop.alternativeGroup ? currentDay.visits.filter((other) => other.stopId !== stop.id && itineraryTrip.stops.find((entry) => entry.id === other.stopId)?.alternativeGroup === stop.alternativeGroup).map((other) => itineraryTrip.stops.find((entry) => entry.id === other.stopId)!.name) : [];
                return <div key={visit.stopId}><LegDetails edge={visit.leg} places={recoveryPlaces} app={cityApp} onMode={checkedDay || stale ? undefined : (mode) => editStop(stop.id, { mode })} /><button className={`itinerary-stop ${selected === stop.id ? "selected" : ""}`} onClick={() => selectLocation(stop.id)}><span className="stop-number">{index + 1}</span><span className="stop-heading"><strong>{stop.name}{isMustSee(trip.stops.find((entry) => entry.id === stop.id) ?? stop) && <Star size={12} className="must-see-icon" role="img" aria-label="Must-see" />}</strong><span>{formatMinute(itineraryTrip, day, visit.start)} - {formatMinute(itineraryTrip, day, visit.end)} · {visit.end - visit.start} min</span>{alternatives.length > 0 && <span className="alternative-note">Alternative to {alternatives.join(", ")}; both fit</span>}{trip.stops.find((entry) => entry.id === stop.id)?.note && <span className="stop-note">{trip.stops.find((entry) => entry.id === stop.id)!.note}</span>}</span>{stop.fixedTime && <LockKeyhole size={15} />}</button>{rainAt(stop, visit) !== undefined && <RainWarning chance={rainAt(stop, visit)!} onSwap={canSwap ? () => assistant.current?.prefill(swapPrompt(stop.name, `Day ${day + 1}`, rainAt(stop, visit))) : undefined} />}{selected === stop.id && <PlacePhotos key={photoKey ?? stop.id} placeName={stop.name} variant="carousel" total={activePhotoSession?.total} frames={photoFrames} loading={photoLoading} errors={photoErrors} disabledMessage={photoDisabledMessage} onRequest={(photoIndex) => { if (photoKey && photoPlaceId) void requestPhoto(photoKey, photoPlaceId, photoIndex); }} onRetry={(photoIndex) => { if (photoKey && photoPlaceId) void requestPhoto(photoKey, photoPlaceId, photoIndex, true); }} />}{selected === stop.id && <PlaceAbout about={trip.stops.find((entry) => entry.id === stop.id)?.about} />}{mealGaps.filter((gap) => gap.after === stop.id && !afterReturn(gap)).map(mealRow)}</div>;
              })}
              {currentDay?.returnLeg && <><LegDetails edge={currentDay.returnLeg} places={recoveryPlaces} app={cityApp} endpointToDeparture={endpointKey(itineraryTrip, day, "hotel", "to") === "departure"} /><div className="itinerary-start"><span className="hotel-marker small"><Hotel size={15} /></span><div><strong>{endpointKey(itineraryTrip, day, "hotel", "to") === "departure" ? `At ${itineraryTrip.departure!.place || "the station"}` : `Back to ${itineraryTrip.hotel}`}</strong><span>{formatMinute(itineraryTrip, day, (currentDay.visits.at(-1)?.end ?? (checkedDay || savedRecovery ? recoveryMinute(itineraryTrip, day, checkedDay?.departureAt ?? savedRecovery!.departureAt) : dayStart(itineraryTrip, day))) + currentDay.returnLeg.minutes)}</span></div></div></>}
              {mealGaps.filter(afterReturn).map(mealRow)}
              {day === itineraryTrip.days - 1 && currentDay.departureLeg && <LegDetails edge={currentDay.departureLeg} places={recoveryPlaces} app={cityApp} />}
              {day === itineraryTrip.days - 1 && itineraryTrip.departure && <TransferLine trip={itineraryTrip} kind="departure" />}
              {!currentDay?.visits.length && <p className="notice">No sights assigned to this day.</p>}
              {!checkedDay && result && <OmittedPlaces trip={trip} schedule={result.schedule} />}
              <div className="route-notices">{!checkedDay && result?.schedule.warnings.map((warning) => <p key={warning}>{warning}</p>)}<p>Walking routes may lack clear sidewalks or pedestrian paths. Use caution.</p><span>Route information: Google Maps</span>{forecasts[trip.id] && <span><WeatherCredit /></span>}</div>
            </>}
          </div>}
        </section>

        <section className="map-panel" aria-label="City map"><TripMap trip={tab === "itinerary" ? itineraryTrip : trip} places={photoPlaces} schedule={mapSchedule} markerOrder={markerOrder} currentLocation={tab === "itinerary" ? mapLocation : undefined} selectedRoute={tab === "itinerary" ? checkedRoute?.edge : undefined} day={day} selected={selected} about={trip.stops.find((stop) => stop.id === selected)?.about} onSelect={selectLocation} extras={mapExtras} photoTotal={activePhotoSession?.total} photoFrames={photoFrames} photoLoading={photoLoading} photoErrors={photoErrors} photoDisabledMessage={photoDisabledMessage} onPhotoRequest={(placeId, index) => { if (photoKey) void requestPhoto(photoKey, placeId, index); }} onPhotoRetry={(placeId, index) => { if (photoKey) void requestPhoto(photoKey, placeId, index, true); }} /><div className="map-heading"><span className="map-heading-dot" /><span>{trip.city || "Your city"}</span><span className="map-heading-divider" />{tab === "places" ? "All places" : `Day ${day + 1}`}</div>{tab === "itinerary" && (checkedRoute || mapSchedule) && <div className="map-legend"><span><i className="walking-line" />Walking</span><span><i className="transit-line" />Public transit</span></div>}</section>
      </div>
    </main>

    {refreshOpen && <Dialog title="Refresh travel times" onClose={() => { refreshAbort.current?.abort(); setRefreshOpen(false); setRefreshPreview(null); }}>
      {busy === "Refreshing travel times" && <p className="notice" role="status"><LoaderCircle size={16} className="spin" />Checking the saved itinerary</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {refreshPreview && <div aria-label="Refreshed itinerary preview">
        {refreshPreview.result.schedule.days.map((entry) => <section key={entry.day}><h3>Day {entry.day + 1} · {entry.date}</h3>
          {entry.visits.map((visit) => <div key={visit.stopId}><LegDetails edge={visit.leg} places={refreshPreview.result.places} /><p><strong>{refreshPreview.trip.stops.find((stop) => stop.id === visit.stopId)?.name}</strong> · {formatMinute(refreshPreview.trip, entry.day, visit.start)} - {formatMinute(refreshPreview.trip, entry.day, visit.end)}</p></div>)}
          {entry.returnLeg && <><LegDetails edge={entry.returnLeg} places={refreshPreview.result.places} endpointToDeparture={endpointKey(refreshPreview.trip, entry.day, "hotel", "to") === "departure"} /><p>{endpointKey(refreshPreview.trip, entry.day, "hotel", "to") === "departure" ? `At ${refreshPreview.trip.departure!.place || "the station"}` : `Back to ${refreshPreview.trip.hotel}`} · {formatMinute(refreshPreview.trip, entry.day, (entry.visits.at(-1)?.end ?? dayStart(refreshPreview.trip, entry.day)) + entry.returnLeg.minutes)}</p></>}
        </section>)}
        <div className="route-notices">{refreshPreview.result.schedule.warnings.map((warning) => <p key={warning}>{warning}</p>)}<span>Route information: Google Maps</span></div>
      </div>}
      <div className="dialog-actions"><button className="button secondary" onClick={() => { refreshAbort.current?.abort(); setRefreshOpen(false); setRefreshPreview(null); }}>Keep saved itinerary</button>
        {refreshPreview && <button className="button primary" disabled={Boolean(busy) || refreshPreview.tripKey !== planningKey(trip) || refreshPreview.planKey !== JSON.stringify(savedPlan)} onClick={() => {
          if (refreshPreview.tripKey !== planningKey(trip) || refreshPreview.planKey !== JSON.stringify(savedPlan) || validateSchedule(trip, refreshPreview.result.schedule, undefined, refreshPreview.result.places).length) { setError("The trip changed. Refresh again before accepting new timings."); return; }
          const accepted = persistedPlan(refreshPreview.result.schedule, trip, withSparePlaces(refreshPreview.result.places, trip, places));
          setJourney((current) => ({ ...current, plans: { ...current.plans, [trip.id]: accepted } }));
          setResult(refreshPreview.result); setPlaces(withSparePlaces(refreshPreview.result.places, trip, places)); setPlannedFor(planningKey(trip, plannedStopIds(refreshPreview.result.schedule.days), refreshPreview.result.schedule.omitted));
          setRefreshOpen(false); setRefreshPreview(null); setError(""); setNotice("Travel times updated.");
        }}><Check size={16} />Use refreshed times</button>}
        {!busy && !refreshPreview && <button className="button secondary" onClick={() => { setRefreshOpen(false); setPlanningOpen(true); }}><Route size={16} />Replan itinerary</button>}
      </div>
    </Dialog>}
    {planningOpen && <PlanningDialog trip={trip} places={places} accepted={savedPlan} onDraft={saveDraft} planText={(candidate, response) => draftText(draftFor(candidate, response))} onPrint={(candidate, response) => printDraft(draftFor(candidate, response))} canPlan={canPlan} canResearch={Boolean(canUseServices && config.timing)} onClose={() => setPlanningOpen(false)} onAskAssistant={canUseServices && config.assistant ? askAssistant : undefined} onPreview={generate} onCheck={(candidate) => requestJson("/api/plan", { trip: { ...candidate, dayGroups: undefined }, mode: "check", operationId: crypto.randomUUID() })} onResearch={(places) => requestJson("/api/timing", { city: trip.city, places, consent: true, operationId: crypto.randomUUID() })} onApply={(candidate, response) => {
      journeySchema.parse({ ...journey, cities: journey.cities.map((city) => city.id === trip.id ? candidate : city) });
      if (response && (!response.verified || validateSchedule(candidate, response.schedule, undefined, response.places).length)) throw new Error("Only a verified itinerary that respects the current preferences can be accepted.");
      const acceptedPlan = response ? persistedPlan(response.schedule, candidate, withSparePlaces(response.places, candidate, places)) : undefined;
      editVersion.current += 1; setTrip(candidate);
      if (response) {
        setResult(response); setPlaces(withSparePlaces(response.places, candidate, places)); setPlannedFor(planningKey(candidate, plannedStopIds(response.schedule.days), response.schedule.omitted)); setTab("itinerary"); setDay(0);
        setJourney((current) => withoutDraft({ ...current, plans: { ...current.plans, [trip.id]: acceptedPlan! } }, trip.id));
      }
      setPlanningOpen(false); setError(""); setNotice(response ? "Itinerary updated. Check venue hours and ticket conditions before departure." : "Planning preferences updated.");
    }} />}
    {importOpen && <ImportReview trip={trip} extraction={config.extraction} canExtract={Boolean(canUseServices && config.ai)} onClose={() => setImportOpen(false)} onImport={(stops, existing, changes) => {
      const combined = tripSchema.shape.stops.parse([...existing, ...stops]);
      if (combined.some((stop) => stop.day !== null && stop.day >= trip.days)) throw new Error("A visit is assigned outside this trip.");
      // A draft city can be incomplete in other ways; only the imported travel details are checked here.
      const patch: Partial<Trip> = { stops: combined, ...changes, ...(changes.dayGroups ? { dayGroups: [...(trip.dayGroups ?? []), ...changes.dayGroups] } : {}) };
      const issue = tripSchema.safeParse({ ...trip, ...patch }).error?.issues.find((entry) => ["arrival", "departure", "dayGroups", "dailyStart", "dailyEnd"].includes(String(entry.path[0])));
      if (issue) throw new Error(issue.message);
      edit(patch); setTab("places");
      const travel = changes.arrival && changes.departure ? "Arrival and departure set." : changes.arrival ? "Arrival set." : changes.departure ? "Departure set." : "";
      const trips = changes.dayGroups?.length ? `Day trips: ${changes.dayGroups.map((group) => group.name).join(", ")}.` : "";
      const hours = changes.dailyStart ? `Days now run ${changes.dailyStart}–${changes.dailyEnd}.` : "";
      setNotice([stops.length ? `${stops.length} ${stops.length === 1 ? "place" : "places"} added. Confirm each place on the map before planning.` : travel ? "" : "Approved duplicate updates applied.", travel, trips, hours].filter(Boolean).join(" "));
    }} />}
    {search && <Dialog title={search.id === "hotel" ? "Find your hotel" : search.id === "departure" || search.id === "arrival" ? "Find your airport or station" : "Confirm location"} onClose={() => setSearch(null)}><form className="search-form" onSubmit={(event) => { event.preventDefault(); void findPlaces(search.query); }}><label className="field grow">Place or address<input autoFocus disabled={Boolean(busy)} maxLength={350} value={search.query} onChange={(event) => { setSearch({ ...search, query: event.target.value }); setMatches([]); setHasSearched(false); }} /></label><button type="submit" className="button primary" disabled={Boolean(busy)}>{busy ? <LoaderCircle size={17} className="spin" /> : <Search size={17} />}Search</button></form>{error && <p className="notice error" role="alert">{error}</p>}{hasSearched && !matches.length && !error && <p className="notice">No matching places found. {search.id === "hotel" ? "Try the hotel's address or a more specific name." : "Add the street or neighbourhood, or a more specific name."}</p>}<div className="place-matches">{matches.map((place) => <button key={place.id} disabled={Boolean(busy)} onClick={() => void confirmPlace(place)}><MapPin size={19} /><span><strong>{place.name}</strong><small>{place.address}</small>{place.closed && <small className="place-closed">{place.closed === "permanently" ? "Permanently closed" : "Temporarily closed"}</small>}</span><ArrowUpRight size={17} /></button>)}</div><p className="provider-attribution">Google Maps</p></Dialog>}
    {settingsOpen && <Dialog title="Connections" onClose={() => setSettingsOpen(false)}><div className="connection-list">{[{ label: "Google sign-in", ready: config.auth }, { label: "Trip storage", ready: config.database }, { label: "Google Maps", ready: config.maps }, { label: "Place search and routes", ready: config.routes }, { label: "AI import", ready: config.ai }].map((service) => <div key={service.label}><span>{service.label}</span><span className={`service-state ${service.ready ? "ready" : ""}`}>{service.ready ? "Enabled" : "Not set up"}</span></div>)}</div><p className="notice">Do not include passwords or API keys in trips or uploaded documents.</p><div className="connection-limits"><ShieldCheck size={17} /><span>Restricted access · Usage limits apply</span></div><div className="dialog-actions"><button className="button secondary" disabled={Boolean(busy)} onClick={() => backupInput.current?.click()}><FileInput size={16} />Open backup</button><button className="button secondary" disabled={Boolean(busy)} onClick={() => { setSettingsOpen(false); setSetup("new"); }}><Plus size={16} />New trip</button>{!config.email && <button className="button primary" disabled={!config.auth} onClick={() => void signIn("google")}><UserRound size={16} />Sign in</button>}</div></Dialog>}
    {savedTrips && <Dialog title="My trips" onClose={() => setSavedTrips(null)}><div className="saved-trips">{savedTrips.length ? savedTrips.map((entry) => <div key={entry.data.id}><button className="saved-trip" disabled={Boolean(busy)} aria-current={entry.data.id === journey.id || undefined} onClick={() => entry.data.id === journey.id ? setSavedTrips(null) : loadSaved(entry)}><span className="saved-trip-icon"><MapPin size={22} /></span><span><strong>{entry.data.title}</strong><small>{asJourney(entry.data).cities.map((city) => city.city).join(" / ")} · {asJourney(entry.data).cities[0].startDate}</small></span>{entry.data.id === journey.id ? <span className="saved-trip-current">Open now</span> : <ArrowUpRight size={17} />}</button>{hasRecap(asJourney(entry.data, entry.plan), now) && <button className="icon-button" title={`Recap of ${entry.data.title}`} aria-label={`Recap of ${entry.data.title}`} disabled={Boolean(busy)} onClick={() => { if (entry.data.id === journey.id) { setSavedTrips(null); setRecapOpen(true); } else if (loadSaved(entry)) setRecapOpen(true); }}><BookOpen size={17} /></button>}<button className="icon-button" title={`Duplicate ${entry.data.title}`} aria-label={`Duplicate ${entry.data.title}`} disabled={Boolean(busy)} onClick={() => void perform("Duplicating trip", async () => {
      const copy = duplicateJourney(journeySchema.parse(asJourney(entry.data, entry.plan)));
      const response = await requestJson(`/api/trips/${copy.id}`, { journey: copy, revision: 0 }, "PUT");
      setSavedTrips((current) => [{ data: copy, revision: response.revision, plan: null, updatedAt: new Date().toISOString() }, ...(current ?? [])]);
    })}><Copy size={17} /></button><button className="icon-button danger" title={`Delete ${entry.data.title}`} aria-label={`Delete ${entry.data.title}`} disabled={Boolean(busy)} onClick={() => { if (window.confirm(`Delete ${entry.data.title}?`)) void perform("Deleting trip", async () => { await requestJson(`/api/trips/${entry.data.id}`, undefined, "DELETE"); postToApp("travellerTripMode", { type: "removed", journeyId: entry.data.id }); setSavedTrips((current) => current!.filter((item) => item.data.id !== entry.data.id)); if (journey.id === entry.data.id) { setRevision(0); setSavedFor(""); } }); }}><Trash2 size={17} /></button></div>) : <p className="notice">No saved trips yet.</p>}</div><div className="dialog-actions"><button className="button primary" disabled={Boolean(busy)} onClick={() => { setSavedTrips(null); setSetup("new"); }}><Plus size={16} />New trip</button></div></Dialog>}
    {setup && <NewTripDialog adding={setup === "add"} available={setup === "add" ? 10 - journey.cities.length : 10} startDate={setup === "add" ? tripDate(journey.cities.at(-1)!, journey.cities.at(-1)!.days) : newTrip().startDate} onClose={() => setSetup(null)} onCreate={(next) => {
      if (setup === "new") { if (confirmDiscard()) openJourney(next); }
      else {
        const combined = journeySchema.parse({ ...journey, cities: [...journey.cities, ...next.cities] });
        setJourney(combined); switchCity(next.cities[0].id); setSetup(null);
      }
    }} />}
    <input ref={backupInput} hidden type="file" accept="application/json" aria-label="Open trip backup" onChange={(event) => {
      const file = event.target.files?.[0]; if (!file) return;
      void perform("Opening backup", async () => { if (file.size > 10_000_000) throw new Error("The backup is too large."); const restored = restoreJourney(JSON.parse(await file.text())); if (confirmDiscard()) openJourney(restored); });
    }} />
    {draftOpen && draft?.plan.snapshot && <DraftPlanDialog city={trip.city || "This city"} draft={draft} accepted={savedPlan?.snapshot ? savedPlan : null} upToDate={draftCurrent(draft, trip)} busy={Boolean(busy)} error={draftError}
      text={() => draftText(draft)} onPrint={() => printDraft(draft)} onAccept={acceptDraft}
      onDiscard={() => { setJourney((current) => withoutDraft(current, trip.id)); setDraftOpen(false); setDraftError(""); }}
      onReplan={() => { setDraftOpen(false); setDraftError(""); setPlanningOpen(true); }} onClose={() => { setDraftOpen(false); setDraftError(""); }} />}
    {recoveryOpen && dayStopIds && <DayRecoveryDialog key={`${trip.id}:${date}:${recoveryAdd ?? ""}`} trip={trip} day={day} stopIds={dayStopIds} progress={progress} add={recoveryAdd} plannedDay={currentDay} selectedRoute={checkedRoute} onClearRoute={() => setLiveRoute(undefined)} onProgress={recordProgress} onClose={() => { setRecoveryOpen(false); setRecoveryAdd(undefined); }} onRoute={(route) => { setLiveRoute({ ...route, cityId: trip.id, day, version: progress.version, planKey: recoveryPlanKey(trip, day, dayStopIds) }); }} onApply={(request, option, checkedAt) => {
      if (progress.version !== request.progress.version || request.progress.planKey !== recoveryPlanKey(trip, day, dayStopIds) || validateDayRecovery(request, option).length) throw new Error("The day changed. Refresh the recovery preview.");
      const next = applyDayRecovery(progress, option, { trip, day: option.day, checkedAt, departureAt: request.departureAt, origin: request.origin, places }, request.add); recordProgress(next);
      setLiveDay({ cityId: trip.id, version: next.version, planKey: next.planKey, day: option.day, checkedAt, departureAt: request.departureAt, origin: request.origin });
      setNotice(request.add ? "Added to today" : "Today's plan updated. Other days are unchanged.");
    }} />}
    {recapOpen && <RecapDialog journey={journey} now={now} onJournal={recordJournal} onClose={() => setRecapOpen(false)} />}
    {tripModeReady && !tripMode && <button className="trip-mode-pill" onClick={openTripMode}><Navigation size={17} />{todayInTrip ? "Today's plan" : "Start trip"}</button>}
    {tripMode && <TripMode title={journey.title} cities={journey.cities} plans={journey.plans} execution={journey.execution} start={{ cityId: trip.id, day }} canTrack photos={canLoadPhotos} tickets={tripTickets} forecasts={forecasts} onSwap={canSwap ? swapVisit : undefined} journal={journey.journal} onJournal={recordJournal} transport={journey.transport} onTransport={recordTransport} onProgress={recordCityProgress} exitSignal={tripExit} onClose={() => { setTripMode(false); leaveTripMode(); }} onAdjustToday={adjustToday} />}
    {canUseServices && config.assistant && <Assistant journey={journey} view={{ cityId: trip.id, day, tripMode, today: todayInTrip }} forecasts={forecasts} model={config.assistant.model} thoroughModel={config.assistant.thoroughModel} onApply={applyAssistant} onUndo={undoAssistant} onReplan={replanFromAssistant} ref={assistant} />}
  </div>;
}
