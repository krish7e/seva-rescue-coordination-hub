import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertTriangle, ArrowRight, Building2, CheckCircle2, HandHeart, LifeBuoy, Package, RefreshCw, ShieldCheck, Siren, Truck, Users, Grid3x3 } from "lucide-react";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { GeoMap, MapLegend, type Pin } from "@/components/GeoMap";
import { Button, Panel, PriorityTag, SimLabel, Stat, Tag } from "@/components/seva";
import { RIVER, TOWNS, MEDICAL } from "@/lib/data";
import { minsAgo } from "@/lib/logic";
import { meta } from "@/lib/meta";
import { useLiveRequests } from "@/lib/resq/live";
import {
  isOpenRequest,
  priorityOf,
  REQUEST_STATUS_TONE,
  sortRequests,
  statusTitle,
  type RequestRow,
} from "@/lib/resq/requests";
import { useStore } from "@/lib/store";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/")({
  head: () => meta("Command Centre", "Live situational overview of SOS reports, critical grids, rescue teams and shelters across Assam."),
  component: CommandCentre,
});

const LAYERS = ["Population Heat", "Flood Extent", "Risk Grid", "Shelters", "Rescue Teams"] as const;
type Layer = (typeof LAYERS)[number];

function errorMessage(error: unknown, fallback: string) {
  if (error instanceof Error && error.message) return error.message;
  return (error as { message?: string } | null)?.message || fallback;
}

function CommandCentre() {
  const s = useStore();
  const live = useLiveRequests();
  const [layers, setLayers] = useState<Set<Layer>>(new Set(["Population Heat", "Flood Extent", "Shelters", "Rescue Teams"]));
  const [focus, setFocus] = useState<[number, number] | null>(null);
  const [acceptingId, setAcceptingId] = useState<string | null>(null);

  const openRequests = useMemo(() => live.rows.filter(isOpenRequest), [live.rows]);
  const awaiting = useMemo(() => openRequests.filter((row) => !row.accepted_at), [openRequests]);
  const queue = useMemo(() => sortRequests(openRequests), [openRequests]);
  const critCells = s.cells.filter((c) => c.risk === "Critical" || c.risk === "High").length;
  const deployed = s.teams.filter((t) => t.status === "Deployed").length;
  const toggle = (layer: Layer) => setLayers((previous) => {
    const next = new Set(previous);
    if (next.has(layer)) next.delete(layer); else next.add(layer);
    return next;
  });

  async function acceptRequest(row: RequestRow) {
    if (acceptingId) return;
    setAcceptingId(row.id);
    try {
      await live.acceptRequest(row);
      toast.success(`${row.tracking_code} accepted and saved to Supabase`);
    } catch (error) {
      toast.error(errorMessage(error, "Could not accept this request."));
    } finally {
      setAcceptingId(null);
    }
  }

  const pins = useMemo<Pin[]>(() => [
    ...TOWNS.map(([name, lat, lng]) => ({ id: name, lat, lng, kind: "town" as const, label: name })),
    ...queue.filter((row) => row.latitude !== null && row.longitude !== null).map((row) => {
      const priority = priorityOf(row);
      return {
        id: row.id,
        lat: row.latitude as number,
        lng: row.longitude as number,
        kind: "sos" as const,
        text: "SOS",
        tip: row.tracking_code,
        pulse: priority === "Critical",
        variant: priority === "Medium" ? ("medium" as const) : priority === "Low" ? ("low" as const) : undefined,
      };
    }),
    ...(layers.has("Shelters") ? s.shelters.map((x) => ({ id: x.id, lat: x.lat, lng: x.lng, kind: "shelter" as const, text: "⌂", tip: `${x.name} · ${x.capacity - x.occupied} spaces` })) : []),
    ...(layers.has("Shelters") ? MEDICAL.map((x) => ({ id: x.id, lat: x.lat, lng: x.lng, kind: "medical" as const, text: "+", tip: x.name })) : []),
    ...(layers.has("Rescue Teams") ? s.teams.map((t) => ({ id: t.id, lat: t.lat, lng: t.lng, kind: "team" as const, text: "⛵", tip: `${t.name} · ${t.status}` })) : []),
  ], [queue, s.shelters, s.teams, layers]);

  const heat = layers.has("Population Heat") ? [
    { lat: 26.05, lng: 90.1, radius: 32000, color: "--critical", opacity: 0.32 }, { lat: 26.3, lng: 91.1, radius: 28000, color: "--high", opacity: 0.3 },
    { lat: 26.3, lng: 92.4, radius: 36000, color: "--critical", opacity: 0.32 }, { lat: 26.7, lng: 93.7, radius: 30000, color: "--high", opacity: 0.28 },
    { lat: 26.2, lng: 91.7, radius: 22000, color: "--medium", opacity: 0.28 }, { lat: 27.4, lng: 94.8, radius: 26000, color: "--medium", opacity: 0.25 },
  ] : [];
  const grid = layers.has("Risk Grid") ? s.cells.filter((c) => c.risk !== "None").map((c) => {
    const lat = 26.9 - c.row * 0.14, lng = 92.0 + c.col * 0.175;
    return { id: c.id, bounds: [[lat, lng], [lat - 0.14, lng + 0.175]] as [[number, number], [number, number]], color: `--${c.risk.toLowerCase()}`, opacity: 0.3 };
  }) : [];

  return (
    <div className="space-y-5">
      <div className="grid gap-4 xl:grid-cols-[1fr_auto] xl:items-center">
        <div>
          <div className="text-xs font-bold uppercase tracking-[0.2em] text-primary">Command Centre · Assam Floods</div>
          <h1 className="mt-1 text-3xl font-bold md:text-4xl">Every second matters.</h1>
          <p className="mt-1 text-sm text-muted-foreground">Live citizen SOS requests from Supabase, coordinated with simulated flood-response context.</p>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1.5"><span className={cn("h-2 w-2 rounded-full", live.error ? "bg-high" : "bg-success")} />Live from Supabase{live.lastLoaded ? ` · refreshed ${live.lastLoaded}` : ""}</span>
            <button type="button" onClick={() => void live.refresh()} disabled={live.loading} className="inline-flex items-center gap-1 font-semibold text-primary disabled:opacity-50">
              <RefreshCw className={cn("h-3 w-3", live.loading && "animate-spin")} />{live.loading ? "Syncing…" : "Refresh"}
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat tone="critical" icon={<Siren className="h-5 w-5" />} value={openRequests.length} label="Live SOS Reports" sub={`${awaiting.length} awaiting acceptance`} />
          <Stat tone="high" icon={<AlertTriangle className="h-5 w-5" />} value={critCells} label="Critical Grids" sub="High risk · simulated" />
          <Stat icon={<Users className="h-5 w-5" />} value={deployed} label="Active Teams" sub="On ground · simulated" />
          <Stat tone="success" icon={<Building2 className="h-5 w-5" />} value={s.shelters.filter((x) => x.open).length} label="Shelters" sub="Open · demo" />
        </div>
      </div>

      {live.error && <p role="alert" className="rounded-lg border border-critical/40 bg-critical/10 p-3 text-sm text-critical">Live sync issue: {live.error}. Showing the last loaded requests; try Refresh.</p>}

      <div className="grid gap-5 xl:grid-cols-[1fr_360px]">
        <div className="panel relative h-[520px] overflow-hidden p-0">
          <div className="absolute left-3 right-3 top-3 z-[500] flex flex-wrap gap-2">
            {LAYERS.map((layer) => (
              <button key={layer} onClick={() => toggle(layer)} className={cn("rounded-lg border px-3 py-1.5 text-xs font-semibold backdrop-blur", layers.has(layer) ? "border-primary bg-primary/20 text-primary" : "border-border bg-popover/80 text-muted-foreground")}>{layer}</button>
            ))}
          </div>
          <GeoMap center={[26.4, 92.3]} zoom={7} fitTo={focus} pins={pins} circles={heat} rects={grid}
            lines={[...(layers.has("Flood Extent") ? [{ points: RIVER, color: "--info", weight: 26, opacity: 0.35 }] : []), { points: RIVER, color: "--primary", weight: 3, opacity: 0.8 }]} />
          <MapLegend className="bottom-3 left-3" items={[{ label: "Live SOS report", swatch: "--critical" }, { label: "Rescue team (demo)", swatch: "--info" }, { label: "Shelter", swatch: "--success", shape: "square" }, { label: "Flood extent", swatch: "--info", shape: "line" }, { label: "High population exposure", swatch: "--high" }]} />
        </div>

        <Panel
          title="Live Rescue Queue"
          action={<Tag tone={awaiting.length ? "critical" : "muted"}>{awaiting.length} pending</Tag>}
          className="flex max-h-[520px] flex-col"
        >
          <div className="-mx-1 flex-1 space-y-2 overflow-y-auto px-1">
            {queue.length === 0 && (
              <div className="py-10 text-center text-sm text-muted-foreground">
                {live.rows.length === 0 ? (
                  <>
                    <p className="font-medium text-foreground">No live requests yet.</p>
                    <p className="mt-1 text-xs">Submit an SOS from the ResQ-Flow web app. It appears here automatically and can be accepted from this dashboard.</p>
                  </>
                ) : (
                  "Queue clear — all live SOS requests are completed."
                )}
              </div>
            )}
            {queue.map((row) => {
              const priority = priorityOf(row);
              const hasCoords = row.latitude !== null && row.longitude !== null;
              return (
                <div key={row.id} className="rounded-lg border border-border bg-background/40 p-3 hover:border-primary/50">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      onClick={() => hasCoords && setFocus([row.latitude as number, row.longitude as number])}
                      className="break-all text-left font-mono text-xs font-semibold hover:text-primary"
                    >
                      {row.tracking_code}
                    </button>
                    <PriorityTag p={priority} />
                  </div>
                  <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{row.details}</p>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
                    <Tag tone={REQUEST_STATUS_TONE[row.status] ?? "muted"}>{statusTitle(row.status)}</Tag>
                    {row.accepted_at ? <Tag tone="low">Accepted</Tag> : <Tag tone="critical">New</Tag>}
                    <span>{row.landmark || "Location pinned"}</span>
                    <span>· {row.people_affected} people</span>
                    <span>· {minsAgo(new Date(row.created_at).getTime())}</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2">
                    <Link to="/rescue" search={{ id: row.id }} className="text-xs font-semibold text-primary">Open details</Link>
                    {row.accepted_at ? (
                      <span role="status" className="inline-flex items-center gap-1 text-[11px] font-semibold text-success"><CheckCircle2 className="h-3.5 w-3.5" />Saved in Supabase</span>
                    ) : (
                      <Button
                        size="sm"
                        variant={priority === "Critical" ? "danger" : "primary"}
                        disabled={acceptingId === row.id}
                        onClick={() => void acceptRequest(row)}
                      >
                        {acceptingId === row.id ? "Accepting…" : "Accept request"}
                      </Button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          <Link to="/rescue" className="mt-3 flex items-center justify-center gap-1 text-sm font-semibold text-primary">Open Rescue Operations <ArrowRight className="h-4 w-4" /></Link>
        </Panel>
      </div>

      <div className="grid gap-5 xl:grid-cols-[1fr_1fr]">
        <Panel title={<span className="flex items-center gap-2">NGO &amp; Volunteer Resources <SimLabel /></span>} action={<Link to="/ngos" className="text-xs font-semibold text-primary">View all</Link>}>
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              { i: HandHeart, v: s.orgs.length, l: "NGOs", sub: "Active" },
              { i: Users, v: s.orgs.reduce((a, o) => a + o.volunteers, 0) + 160, l: "Volunteers", sub: "On ground" },
              { i: Truck, v: s.dispatches.filter((d) => d.status !== "Delivered").length + 32, l: "Relief Vehicles", sub: "Deployed" },
              { i: Package, v: `${(s.resources.find((r) => r.id === "R1")!.stock / 336).toFixed(1)}T`, l: "Materials", sub: "Dispatched" },
            ].map((x) => (
              <div key={x.l} className="rounded-lg border border-border bg-background/40 p-3">
                <x.i className="h-5 w-5 text-primary" />
                <div className="mt-2 font-display text-2xl font-bold">{x.v}</div>
                <div className="text-sm">{x.l}</div>
                <div className="text-xs text-muted-foreground">{x.sub}</div>
              </div>
            ))}
          </div>
          <div className="mt-4 grid grid-cols-2 gap-2 md:grid-cols-4">
            {[{ to: "/rescue", l: "Rescue Ops", i: LifeBuoy }, { to: "/risk-grid", l: "Risk Grid", i: Grid3x3 }, { to: "/resources", l: "Dispatch supplies", i: Package }, { to: "/shelters", l: "Shelters", i: Building2 }].map((q) => (
              <Link key={q.to} to={q.to} className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-xs font-semibold hover:border-primary hover:text-primary"><q.i className="h-4 w-4" />{q.l}</Link>
            ))}
          </div>
        </Panel>
        <Panel title={<span className="flex items-center gap-2">Verified Updates <SimLabel /></span>} action={<Link to="/updates" className="text-xs font-semibold text-primary">View all</Link>}>
          <div className="space-y-2">
            {s.alerts.filter((a) => a.source !== "UNVERIFIED").slice(0, 4).map((a) => (
              <div key={a.id} className="flex items-start gap-3 rounded-lg border border-border bg-background/40 p-3">
                <ShieldCheck className={cn("mt-0.5 h-4 w-4 shrink-0", a.source === "GOVT" ? "text-info" : "text-success")} />
                <div className="min-w-0 flex-1 text-sm">{a.text}</div>
                <div className="shrink-0 text-right">
                  <Tag tone={a.source === "GOVT" ? "info" : "low"}>{a.source}</Tag>
                  <div className="mt-1 text-[11px] text-muted-foreground">{a.time}</div>
                </div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}
