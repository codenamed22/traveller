"use client";

import { FileText, Image as ImageIcon, LoaderCircle, Paperclip, Ticket as PassIcon, X } from "lucide-react";
import { useRef, useState } from "react";
import { ticketAccept, type Ticket, type TicketPlace } from "@/lib/tickets";
import { pkpassType } from "@/lib/pkpass";
import { deleteTicket, uploadTicket } from "@/lib/ticket-upload";

export function Tickets({ tripId, place, tickets, onAdd, onRemove }: { tripId: string; place: TicketPlace; tickets: Ticket[]; onAdd: (ticket: Ticket) => void; onRemove: (id: string) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const url = (id: string) => `/api/trips/${tripId}/tickets/${id}`;

  async function add(chosen: File) {
    setBusy(true); setError("");
    try { onAdd(await uploadTicket(tripId, place, chosen)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Couldn't add the ticket."); }
    finally { setBusy(false); }
  }

  async function remove(ticket: Ticket) {
    if (!window.confirm(`Delete ${ticket.name}?`)) return;
    setError("");
    try { await deleteTicket(tripId, ticket.id); onRemove(ticket.id); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Couldn't delete the ticket."); }
  }

  return <div className="tickets">
    {tickets.map((ticket) => <span key={ticket.id} className="ticket">
      <a href={url(ticket.id)} target="_blank" rel="noopener">{ticket.mime === pkpassType ? <PassIcon size={14} /> : ticket.mime === "application/pdf" ? <FileText size={14} /> : <ImageIcon size={14} />}<span>{ticket.name}</span></a>
      <button type="button" className="icon-button" aria-label={`Delete ${ticket.name}`} title="Delete" onClick={() => void remove(ticket)}><X size={13} /></button>
    </span>)}
    <button type="button" className="text-button" disabled={busy} onClick={() => input.current?.click()}>{busy ? <LoaderCircle size={14} className="spin" /> : <Paperclip size={14} />}Add ticket</button>
    <input ref={input} type="file" hidden accept={ticketAccept} aria-label="Ticket file" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void add(file); }} />
    {error && <p className="notice error" role="alert">{error}</p>}
  </div>;
}
