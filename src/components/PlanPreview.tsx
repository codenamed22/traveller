import { Footprints, LockKeyhole, TrainFront } from "lucide-react";
import { formatMinute, type Schedule, type Trip } from "@/lib/trip";
import { OmittedPlaces } from "./OmittedPlaces";

// A suggested itinerary before it is accepted: each day's visits with their times and travel, the places left out and
// the route notices. Shown by Plan my days and by a city's draft plan.
export function PlanPreview({ trip, schedule }: { trip: Trip; schedule: Schedule }) {
  const stop = (id: string) => trip.stops.find((candidate) => candidate.id === id);
  return <>
    <div className="plan-preview" aria-label="Suggested itinerary">
      {schedule.days.map((day) => {
        const travel = day.visits.reduce((total, visit) => total + visit.leg.minutes, day.returnLeg?.minutes ?? 0);
        const visitMinutes = day.visits.reduce((total, visit) => total + visit.end - visit.start, 0);
        return <section className="plan-preview-day" key={day.day}><h3>Day {day.day + 1} <span>{day.date}</span></h3><p className="quiet">{day.visits.length} places / {Math.round(visitMinutes)} min visiting / {travel} min travel</p><ol>{day.visits.map((visit) => <li key={visit.stopId}><span className="preview-time">{formatMinute(trip, day.day, visit.start)} - {formatMinute(trip, day.day, visit.end)}</span><div><strong>{stop(visit.stopId)?.name}</strong><small>{visit.leg.mode === "WALK" ? <Footprints size={13} /> : <TrainFront size={13} />}{visit.leg.mode === "WALK" ? "Walk" : "Public transit"} {visit.leg.minutes} min{visit.leg.assumed ? " (assumed)" : ""}{visit.leg.timetableDate ? ` (timetable of ${visit.leg.timetableDate})` : ""}{stop(visit.stopId)?.fixedTime && <LockKeyhole size={12} />}</small></div></li>)}</ol>{day.returnLeg && <p className="quiet">Return to {trip.hotel}: {day.returnLeg.mode === "WALK" ? "walk" : "public transit"}, {day.returnLeg.minutes} min{day.returnLeg.assumed ? " (assumed)" : ""}{day.returnLeg.timetableDate ? ` (timetable of ${day.returnLeg.timetableDate})` : ""}</p>}{!day.visits.length && <p className="quiet">No places assigned.</p>}</section>;
      })}
    </div>
    <OmittedPlaces trip={trip} schedule={schedule} />
    <div className="route-notices">{schedule.warnings.map((warning) => <p key={warning}>{warning}</p>)}<p>Walking routes may lack pedestrian paths. Transit can include walking to stations.</p><span>Route information: Google Maps</span></div>
  </>;
}
