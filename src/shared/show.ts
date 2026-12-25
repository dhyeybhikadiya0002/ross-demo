/**
 * The starting show: a fictional hockey game. Every team, player and headline is invented.
 */
import type { Item, State } from "./state.ts";

const lt = (id: string, title: string, name: string, line2: string): Item => ({
  id, template: "lower-third", title, data: { name, line2 },
});

export function initialShow(): State {
  const rundown: Item[] = [
    { id: "bug", template: "scorebug", title: "Scorebug", data: {} },
    lt("lt-host", "Host", "Maya Okafor", "Play-by-play · Ravens Radio Network"),
    lt("lt-analyst", "Analyst", "Luc Tremblay", "Colour commentary"),
    { id: "fs-lineup", template: "fullscreen", title: "Starting lineups", data: {
      heading: "Starting lineups",
      left: "C  Sam Whitford\nLW Jonah Reyes\nRW Theo Lindqvist\nD  Ari Mensah\nD  Cole Barrette\nG  Nils Haugen",
      right: "C  Owen Patel\nLW Mateo Silva\nRW Finn Doherty\nD  Kai Nakamura\nD  Remy Gagnon\nG  Eli Brandt",
    } },
    lt("lt-goal", "Goal scorer", "#19 Sam Whitford", "Goal · 3rd of the season · assists Reyes, Mensah"),
    { id: "fs-stats", template: "fullscreen", title: "Period stats", data: {
      heading: "End of 1st period",
      left: "Shots  12\nHits  9\nFaceoffs  55%\nPower play  1/2",
      right: "Shots  8\nHits  14\nFaceoffs  45%\nPower play  0/1",
    } },
    lt("lt-penalty", "Penalty", "#4 Remy Gagnon", "2:00 minor · Tripping"),
    { id: "ticker", template: "ticker", title: "League ticker", data: {
      text: "Final: Sudbury Wolves 4, Barrie Owls 2  •  Hamilton Forge 3, London Lakers 3 (SO pending)  •  Trade: Windsor sends D Ty Moreau to Guelph  •  Next home game: Saturday 7 pm vs Sarnia",
    } },
  ];
  return {
    version: 0,
    rundown,
    preview: "bug",
    program: {},
    home: { name: "Ottawa Ravens", short: "OTT", colour: "#c8102e", score: 0, shots: 0 },
    away: { name: "Kingston Pike", short: "KGN", colour: "#1f5fbf", score: 0, shots: 0 },
    period: 1,
    clock: { running: false, remainingMs: 20 * 60_000, startedAt: 0, periodMs: 20 * 60_000 },
  };
}
