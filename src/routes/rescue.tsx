import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { Check, List, Map as MapIcon, MapPin, Search } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { GeoMap, MapLegend, type Pin } from "@/components/GeoMap";
import { RequestPanel } from "@/components/resq/RequestPanel";
import { Button, Panel, PriorityTag, Segmented, Tag, field } from "@/components/seva";
import { minsAgo } from "@/lib/logic";
import { meta } from "@/lib/meta";
import { useLiveRequests } from "@/lib/resq/live";
import {
  formatTimestamp,
  priorityOf,
  requestTab,
  REQUEST_STATUS_TONE,
  sortRequests,
  statusTitle,
  type RequestRow,
  type RequestTab,
} from "@/lib/resq/requests";
import { cn } from "@/lib/utils";

export const Route = createFileRoute("/rescue")({
  validateSearch: (s: Record<string, unknown>) => ({
    id: typeof s.id === "string" ? s.id : undefined,
    tab: (["Active", "Assigned", "Completed"].includes(s.tab as string) ? s.tab : undefined) as RequestTab | undefined,
  }) as { id?: string; tab?: RequestTab },
  head: () => meta("Rescue Operations", "Triage live citizen SOS requests, accept them into the command centre and post updates back to the app."),
  component: Rescue,
});

const TIMELINE = [
  { value: "received", title: "Received" },
  { value: "verified", title: "Verified" },
  { value: "assigned", title: "Assigned" },
  { value: "en_route", title: "En route" },
  { value: "rescued", title: "Rescued" },
  { value: "handover", title: "Medical handover" },
  { value: "closed", title: "Closed" },
];

function matchesQuery(row: RequestRow, query: string) {
  const text = [
    row.tracking_code,
    row.details,
    row.landmark ?? "",
    ...(row.categories ?? []),
    row.status,
    statusTitle(row.status),
  ].join(" ").toLowerCase();
  return text.includes(query);
}

function Rescue() {
  const live = useLiveRequests();
  const { id, tab: tabQ } = Route.useSearch();
  const nav = useNavigate({ from: "/rescue" });
  const initialMatch = id ? live.rows.find((row) => row.id === id) : undefined;
  const [tab, setTab] = useState<RequestTab>(tabQ ?? (initialMatch ? requestTab(initialMatch.status) : "Active"));
  const [view, setView] = useState<"map" | "list">("map");
  const [q, setQ] = useState("");

  useEffect(() => {
    if (!id) return;
    const match = live.rows.find((row) => row.id === id);
    if (match) setTab(requestTab(match.status));
    // Only react to a newly selected request id; manual tab changes should stick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const counts = useMemo(() => {
    const next: Record<RequestTab, number> = { Active: 0, Assigned: 0, Completed: 0 };
    live.rows.forEach((row) => { next[requestTab(row.status)] += 1; });
    return next;
  }, [live.rows]);

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return sortRequests(live.rows.filter((row) => requestTab(row.status) === tab && (!needle || matchesQuery(row, needle))));
  }, [live.rows, tab, q]);

  const sel = live.rows.find((row) => row.id === id) ?? list[0] ?? null;

  const select = (requestId: string) => {
    nav({ search: (previous) => ({ ...previous, id: requestId }) });
  };

  const handleRequestUpdated = (updated: RequestRow) => {
    const nextTab = requestTab(updated.status);
    if (nextTab !== tab) setTab(nextTab);
    nav({ search: (previous) => ({ ...previous, id: updated.id, tab: nextTab }) });
  };

  const pins: Pin[] = list.filter((row) => row.latitude !== null && row.longitude !== null).map((row) => {
    const priority = priorityOf(row);
    return {
      id: row.id,
      lat: row.latitude as number,
      lng: row.longitude as number,
      kind: "sos" as const,
      text: "SOS",
      tip: row.tracking_code,
      label: row.id === sel?.id ? row.tracking_code : undefined,
      selected: row.id === sel?.id,
      pulse: priority === "Critical",
      variant: priority === "Medium" ? ("medium" as const) : priority === "Low" ? ("low" as const) : undefined,
      onClick: () => select(row.id),
    };
  });

  const currentStep = sel ? Math.max(0, TIMELINE.findIndex((step) => step.value === sel.status)) : 0;
  const fitTo: [number, number] | null = sel && sel.latitude !== null && sel.longitude !== null ? [sel.latitude, sel.longitude] : null;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
        <div>
          <h1 className="text-2xl font-bold md:text-3xl">Rescue Operations</h1>
          <p className="mt-1 text-xs text-muted-foreground">
            Live citizen requests from Supabase · {live.rows.length} loaded{live.lastLoaded ? ` · refreshed ${live.lastLoaded}` : ""}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="outline" size="sm" disabled={live.loading} onClick={() => void live.refresh()}>
            {live.loading ? "Refreshing…" : "Refresh"}
          </Button>
          <Segmented
            value={tab}
            onChange={(value) => { setTab(value); nav({ search: { tab: value } }); }}
            options={(["Active", "Assigned", "Completed"] as RequestTab[]).map((value) => ({
              value,
              label: <>{value} <span className="ml-1 rounded bg-secondary px-1.5">{counts[value]}</span></>,
            }))}
          />
          <Segmented
            value={view}
            onChange={setView}
            options={[
              { value: "map", label: <span className="flex items-center gap-1"><MapIcon className="h-3.5 w-3.5" />Map View</span> },
              { value: "list", label: <span className="flex items-center gap-1"><List className="h-3.5 w-3.5" />List View</span> },
            ]}
          />
          <div className="relative">
            <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input value={q} onChange={(event) => setQ(event.target.value)} placeholder="Search requests..." className={cn(field, "w-52 pl-9")} />
          </div>
        </div>
      </div>

      {live.error && <p role="alert" className="rounded-lg border border-critical/40 bg-critical/10 p-3 text-sm text-critical">Live sync issue: {live.error}. Showing the last loaded requests; try Refresh.</p>}

      <div className="grid gap-5 xl:grid-cols-[320px_1fr_400px]">
        <Panel title={`${tab} requests`} action={<Tag tone={tab === "Active" ? "critical" : tab === "Assigned" ? "primary" : "low"}>{list.length}</Tag>} className="max-h-[760px] overflow-y-auto">
          <div className="space-y-2">
            {list.length === 0 && (
              <p className="py-8 text-center text-sm text-muted-foreground">
                {live.rows.length === 0 ? "No live citizen requests yet. Submit an SOS from the ResQ-Flow app and it will appear here." : "No live requests in this tab."}
              </p>
            )}
            {list.map((row) => {
              const priority = priorityOf(row);
              return (
                <button
                  key={row.id}
                  onClick={() => select(row.id)}
                  className={cn("w-full rounded-lg border p-3 text-left transition-colors", sel?.id === row.id ? "glow-active bg-primary/5" : "border-border hover:border-primary/40")}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="break-all font-mono text-xs font-bold">{row.tracking_code}</span>
                    <PriorityTag p={priority} />
                  </div>
                  <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground">{row.details}</p>
                  <div className="mt-2 flex items-center gap-1 text-[11px] text-muted-foreground">
                    <MapPin className="h-3 w-3 shrink-0" /><span className="truncate">{row.landmark || "Location pinned"}</span>
                    <span className="shrink-0">· {row.people_affected} people</span>
                  </div>
                  <div className="mt-2 flex items-center justify-between gap-2 text-[11px]">
                    <Tag tone={REQUEST_STATUS_TONE[row.status] ?? "muted"}>{statusTitle(row.status)}</Tag>
                    <span className="text-muted-foreground">{minsAgo(new Date(row.created_at).getTime())}{row.accepted_at ? " · accepted" : " · new"}</span>
                  </div>
                </button>
              );
            })}
          </div>
        </Panel>

        {view === "map" ? (
          <div className="panel relative h-[560px] p-0 xl:h-[660px]">
            <GeoMap center={[26.4, 92.3]} zoom={7} pins={pins} fitTo={fitTo} />
            <MapLegend className="bottom-3 left-3" items={[{ label: "Live SOS request", swatch: "--critical" }, { label: "Selected request", swatch: "--primary" }]} />
          </div>
        ) : (
          <Panel className="max-h-[660px] overflow-auto">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>{["Tracking code", "Priority", "People", "Landmark", "Status", "Accepted", "Reported"].map((heading) => <th key={heading} className="pb-2 pr-3 font-medium">{heading}</th>)}</tr>
              </thead>
              <tbody>
                {list.map((row) => (
                  <tr key={row.id} onClick={() => select(row.id)} className={cn("cursor-pointer border-t border-border hover:bg-secondary/40", sel?.id === row.id && "bg-primary/5")}>
                    <td className="py-2.5 pr-3 font-mono text-xs font-semibold">{row.tracking_code}</td>
                    <td className="pr-3"><PriorityTag p={priorityOf(row)} /></td>
                    <td className="pr-3">{row.people_affected}</td>
                    <td className="max-w-40 truncate pr-3">{row.landmark || "—"}</td>
                    <td className="pr-3">{statusTitle(row.status)}</td>
                    <td className="pr-3 text-xs text-muted-foreground">{row.accepted_at ? formatTimestamp(row.accepted_at) : "Pending"}</td>
                    <td className="text-xs text-muted-foreground">{minsAgo(new Date(row.created_at).getTime())}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {list.length === 0 && <p className="py-8 text-center text-sm text-muted-foreground">No live requests in this view.</p>}
          </Panel>
        )}

        {sel ? (
          <Panel className="max-h-[760px] overflow-y-auto">
            <RequestPanel request={sel} onRequestUpdated={handleRequestUpdated} />
          </Panel>
        ) : (
          <Panel>
            <p className="text-sm text-muted-foreground">
              No live request selected. When a citizen submits an SOS from the ResQ-Flow web app, it appears here automatically and can be accepted into the command centre.
            </p>
          </Panel>
        )}
      </div>

      {sel && (
        <Panel title={<>Request timeline <span className="ml-2 font-mono text-sm font-normal text-muted-foreground">{sel.tracking_code}</span></>}>
          <div className="grid grid-cols-4 gap-y-4 md:grid-cols-7">
            {TIMELINE.map((step, index) => {
              const done = index <= currentStep;
              let stamp = "";
              if (step.value === "received") stamp = formatTimestamp(sel.created_at);
              else if (step.value === "verified" && sel.accepted_at) stamp = formatTimestamp(sel.accepted_at);
              else if (index === currentStep && index > 1) stamp = formatTimestamp(sel.updated_at);
              return (
                <div key={step.value} className="relative flex flex-col items-center text-center">
                  {index < TIMELINE.length - 1 && <div className={cn("absolute left-1/2 top-4 hidden h-0.5 w-full md:block", index < currentStep ? "bg-primary" : "bg-border")} />}
                  <div className={cn("relative z-10 grid h-8 w-8 place-items-center rounded-full border-2", done ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card text-muted-foreground", index === currentStep && "ring-4 ring-primary/25")}>
                    {done ? <Check className="h-4 w-4" /> : index + 1}
                  </div>
                  <div className={cn("mt-2 text-sm font-semibold", !done && "text-muted-foreground")}>{step.title}</div>
                  <div className="text-[11px] text-muted-foreground">{stamp || (done ? "Completed" : "Pending")}</div>
                  {step.value === "verified" && sel.accepted_at && <div className="text-[11px] text-primary">Accepted by command centre</div>}
                </div>
              );
            })}
          </div>
        </Panel>
      )}
    </div>
  );
}
