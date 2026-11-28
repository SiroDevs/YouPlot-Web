export type BeaconStatus = "live" | "paused" | "ended";
export type BeaconChatMode = "off" | "owner_only" | "members";

export type BeaconChatMessage = {
  id: string;
  client_message_id?: string;
  sender_kind: "owner" | "viewer";
  sender_name: string;
  body: string;
  created_at: string;
  delivery?: "sending" | "queued" | "failed";
};

export type BeaconMedia = {
  id: string;
  width: number | null;
  height: number | null;
  lat: number | null;
  lng: number | null;
  caption: string | null;
  taken_at: string | null;
  created_at: string;
  url: string;
  thumb_url?: string;
};

export type BeaconPoint = {
  seq: number;
  recorded_at: string;
  lat: number;
  lng: number;
  accuracy: number | null;
  speed: number | null;
  bearing: number | null;
  altitude: number | null;
  battery: number | null;
};

export type BeaconWaypoint = {
  name: string;
  lat: number;
  lng: number;
  eta?: string;
  order?: number;
};

export type BeaconRoute = {
  polyline?: [number, number][];
  waypoints?: BeaconWaypoint[];
};

export type BeaconStats = {
  dist_km?: number;
  elapsed_s?: number;
  eta_ms?: number;
  next_wp?: string | null;
  plan_day?: number;
  plan_days?: number;
};

export type BeaconSummary = {
  slug: string;
  alias: string;
  title: string | null;
  sport: string | null;
  status: BeaconStatus;
  chat_mode: BeaconChatMode;
  gallery_enabled: boolean;
  route: BeaconRoute | null;
  stats: BeaconStats | null;
  show_speed: boolean;
  delay_seconds: number;
  last_seq: number;
  last_point_at: string | null;
  paused_at: string | null;
  started_at: string;
  ended_at: string | null;
  is_owner: boolean;
};

export type BeaconSnapshot = {
  beacon: BeaconSummary;
  points: BeaconPoint[];
};

export type BeaconLiveState = Pick<BeaconSummary, "status" | "last_point_at" | "paused_at" | "ended_at" | "chat_mode" | "gallery_enabled" | "stats" | "delay_seconds"> & {
  server_now: string;
};
