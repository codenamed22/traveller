import { maxTicketBytes, ticketSchema, type Ticket, type TicketPlace } from "./tickets";

// Large photos of a ticket are made smaller in the browser, keeping enough detail for a barcode.
export async function smallerTicket(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.size <= 1_500_000 || typeof createImageBitmap !== "function") return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch { return file; }
}

// Keeps one file with a saved trip's visit, arrival or departure.
export async function uploadTicket(tripId: string, place: TicketPlace, chosen: File): Promise<Ticket> {
  let response: Response;
  try {
    const file = await smallerTicket(chosen);
    if (file.size > maxTicketBytes) throw new Error("Tickets can be up to 4 MB.");
    const form = new FormData();
    form.set("file", file); form.set("cityId", place.cityId); form.set("target", place.target);
    if (place.stopId) form.set("stopId", place.stopId);
    response = await fetch(`/api/trips/${tripId}/tickets`, { method: "POST", body: form });
  } catch (reason) {
    throw reason instanceof TypeError ? new Error("Couldn't add the ticket: no connection.") : reason;
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.error ?? "Couldn't add the ticket.");
  return ticketSchema.parse(data.ticket);
}

export async function deleteTicket(tripId: string, id: string) {
  let response: Response;
  try { response = await fetch(`/api/trips/${tripId}/tickets/${id}`, { method: "DELETE" }); }
  catch { throw new Error("Couldn't delete the ticket: no connection."); }
  if (!response.ok && response.status !== 404) throw new Error((await response.json().catch(() => null))?.error ?? "Couldn't delete the ticket.");
}
