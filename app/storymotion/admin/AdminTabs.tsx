"use client";
import { useState } from "react";
import { remember } from "./api.ts";
import type { AdminTab, OnAdminError } from "./AdminConsole.tsx";
import { Overview, PERIODS } from "./Overview.tsx";
import { DeckStatsView } from "./DeckStats.tsx";
import { People } from "./People.tsx";
import { ActivityTrail } from "./ActivityTrail.tsx";
import { TemplatesList } from "./templates/TemplatesList.tsx";

function savedDays(): number {
  const n = Number(remember("sm-admin-days"));
  return (PERIODS as readonly number[]).includes(n) ? n : 30;
}

/** The live content of each back-office tab. The Overview and Decks period also sets "generated in the last N days". */
export function AdminTabs({ tab, onError, openTrailFor, trailTarget }: { tab: AdminTab; onError: OnAdminError; openTrailFor: (personId: string) => void; trailTarget: string | null }) {
  const [days, setDays] = useState(savedDays);
  const changeDays = (d: number) => {
    setDays(d);
    remember("sm-admin-days", String(d));
  };
  if (tab === "decks") return <DeckStatsView onError={onError} days={days} onDaysChange={changeDays} />;
  if (tab === "people") return <People onError={onError} openTrailFor={openTrailFor} days={days} />;
  if (tab === "templates") return <TemplatesList onError={onError} />;
  if (tab === "trail") return <ActivityTrail key={trailTarget ?? ""} onError={onError} initialTarget={trailTarget} />;
  return <Overview onError={onError} days={days} onDaysChange={changeDays} />;
}
