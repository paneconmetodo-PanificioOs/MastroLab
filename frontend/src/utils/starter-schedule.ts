import { latestFeeding, starterLabel, type AppState, type Feeding, type Recipe, type StarterType } from "@/src/mastrolab-data";

/** Piano di rinfresco di una ricetta di lievito (Pasta Madre o Licoli): non va in forno, segue solo i rinfreschi. */
export type StarterPlan = { type: StarterType; everyDays: number };

export const starterPresets: { label: string; days: number }[] = [
  { label: "Ogni giorno", days: 1 },
  { label: "A giorni alterni", days: 2 },
  { label: "Ogni settimana", days: 7 },
];
export const MAX_STARTER_DAYS = 60;

export const planLabel = (days: number): string => {
  const preset = starterPresets.find((item) => item.days === days);
  return preset ? preset.label.toLowerCase() : `ogni ${days} giorni`;
};

/** Giorni validi (intero da 1 a 60) oppure null. Accetta testo con virgola o spazi. */
export function parseEveryDays(text: string): number | null {
  const value = Number(text.trim().replace(",", "."));
  return Number.isInteger(value) && value >= 1 && value <= MAX_STARTER_DAYS ? value : null;
}

export type StarterDue = {
  recipe: Recipe;
  plan: StarterPlan;
  /** missing = nessun rinfresco registrato; due = scaduto; ok = in orario. */
  state: "missing" | "due" | "ok";
  last?: Feeding;
  dueAt?: Date;
  overdueHours: number;
};

const DAY = 86400000;

/** Stato dei rinfreschi di tutte le ricette di lievito. L'ultimo rinfresco è quello registrato per quel tipo di lievito. */
export function starterSchedule(state: Pick<AppState, "recipes" | "feedings">, now: number = Date.now()): StarterDue[] {
  const full = { recipes: state.recipes, feedings: state.feedings } as AppState;
  return state.recipes
    .filter((recipe): recipe is Recipe & { starter: StarterPlan } => !!recipe.starter && recipe.starter.everyDays >= 1)
    .map((recipe) => {
      const plan = recipe.starter;
      const last = latestFeeding(full, plan.type);
      if (!last) return { recipe, plan, state: "missing" as const, overdueHours: 0 };
      const dueAt = new Date(new Date(last.at).getTime() + plan.everyDays * DAY);
      const overdue = now - dueAt.getTime();
      return { recipe, plan, last, dueAt, state: overdue >= 0 ? ("due" as const) : ("ok" as const), overdueHours: overdue >= 0 ? Math.floor(overdue / 3600000) : 0 };
    });
}

/** Voce per «Da fare adesso». Solo rinfreschi scaduti o mai registrati: urgente dopo 12 ore di ritardo. */
export function starterTodo(state: Pick<AppState, "recipes" | "feedings">, now: number = Date.now()) {
  return starterSchedule(state, now)
    .filter((item) => item.state !== "ok")
    .map((item) => ({
      id: `starter-${item.recipe.id}`,
      icon: "flask-outline" as const,
      text: item.state === "missing"
        ? `Rinfresco da registrare: ${item.recipe.name} (${starterLabel(item.plan.type)}, nessun rinfresco ancora registrato)`
        : `Rinfresco da fare: ${item.recipe.name} (${planLabel(item.plan.everyDays)}${item.overdueHours >= 1 ? `, in ritardo di ${item.overdueHours} h` : ""})`,
      urgent: item.state === "due" && item.overdueHours >= 12,
      target: (item.plan.type === "Pasta Madre" ? "feeding-madre" : "feeding-licoli") as "feeding-madre" | "feeding-licoli",
    }));
}
