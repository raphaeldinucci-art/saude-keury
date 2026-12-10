import { Activity, Bone, Droplet, FlaskConical, HeartPulse, Pill, Sun, TestTube, Zap } from "lucide-react";
import type { Tone } from "@/lib/saude/types";

export const toneText: Record<Tone, string> = {
  green: "text-tone-green",
  orange: "text-tone-orange",
  red: "text-tone-red",
  gray: "text-tone-gray",
};
export const toneBg: Record<Tone, string> = {
  green: "bg-tone-green-soft text-tone-green",
  orange: "bg-tone-orange-soft text-tone-orange",
  red: "bg-tone-red-soft text-tone-red",
  gray: "bg-tone-gray-soft text-tone-gray",
};

export function GroupIcon({ group, name }: { group: string; name: string }) {
  const k = (group + " " + name).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const Icon = /hemo|sangue|hemat|plaq|leuc/.test(k)
    ? Droplet
    : /lipid|colest|cardio|triglic|hdl|ldl/.test(k)
      ? HeartPulse
      : /vitamin|b12|ferrit|ferro/.test(k)
        ? Pill
        : /vitamina d|25-oh/.test(k)
          ? Sun
          : /tireo|tsh|t4|hormon/.test(k)
            ? Zap
            : /osso|calcio/.test(k)
              ? Bone
              : /urina|renal|creat|ureia/.test(k)
                ? TestTube
                : /glic|insul|hba1c|metab/.test(k)
                  ? Activity
                  : FlaskConical;
  return (
    <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-tone-green-soft text-tone-green">
      <Icon className="size-5" strokeWidth={1.75} />
    </span>
  );
}

export function Logo({ className = "size-9" }: { className?: string }) {
  return (
    <span className={`flex shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground ${className}`}>
      <HeartPulse className="size-5" strokeWidth={2} />
    </span>
  );
}

export const formatDate = (iso: string) => {
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${y}`;
};