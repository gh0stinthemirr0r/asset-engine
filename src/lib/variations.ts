import type { ModelView, GenerationRequest } from "./types";

export type Axis = {
  id: "steps" | "guidance" | "speed" | "seed" | "shift" | "seconds";
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
};

export function axes(model: ModelView, req: GenerationRequest): Axis[] {
  const c = model.constraints;
  const result: Axis[] = [];
  if (req.voice) result.push({ id: "speed", label: "Speech speed", min: 0.5, max: 2, step: 0.05, value: req.voice.speed });
  if (!model.features.fixedSchedule) {
    if (c.minSteps < c.maxSteps)
      result.push({
        id: "steps",
        label: "Steps",
        min: c.minSteps,
        max: c.maxSteps,
        step: 1,
        value: req.steps ?? model.defaults.steps,
      });
    if (c.minGuidance < c.maxGuidance)
      result.push({
        id: "guidance",
        label: "Guidance",
        min: c.minGuidance,
        max: c.maxGuidance,
        step: 0.1,
        value: req.guidance ?? model.defaults.guidance,
      });
  }
  if (model.features.shift && req.music?.shift != null)
    result.push({ id: "shift", label: "Flow shift", min: 1, max: 6, step: 0.1, value: req.music.shift });
  if (model.audio && req.seconds != null && ["sfx", "t2m"].includes(req.task ?? ""))
    result.push({
      id: "seconds",
      label: "Duration (seconds)",
      min: model.audio.minSeconds,
      max: model.audio.maxSeconds,
      step: 1,
      value: req.seconds,
    });
  if (model.features.seed) result.push({ id: "seed", label: "Seed", min: 0, max: 2 ** 32 - 1, step: 1, value: req.seed ?? 1 });
  return result;
}

export function suggested(a: Axis) {
  const delta =
    a.id === "seed"
      ? 1
      : a.id === "speed"
        ? 0.2
        : a.id === "steps"
          ? Math.max(1, Math.round(a.value / 2))
          : a.id === "seconds"
            ? 2
            : 0.5;
  return [
    ...new Set(
      [a.value, a.value + delta, a.value - delta, a.value + delta * 2, a.value - delta * 2, a.min, a.max]
        .map((n) => +n.toFixed(3))
        .filter((n) => n >= a.min && n <= a.max),
    ),
  ]
    .slice(0, 3)
    .join(", ");
}

export function variations(req: GenerationRequest, axis: Axis, values: string) {
  const inputs = values.split(",").map((v) => v.trim());
  const numbers = inputs.map(Number);
  if (inputs.length < 2 || inputs.length > 4 || inputs.includes("") || new Set(numbers).size !== inputs.length)
    throw new Error("Enter two to four different values, separated by commas.");
  if (numbers.some((n) => !Number.isFinite(n) || n < axis.min || n > axis.max || (axis.step === 1 && !Number.isInteger(n))))
    throw new Error("Use " + (axis.step === 1 ? "whole numbers" : "values") + " from " + axis.min + " to " + axis.max + ".");
  return numbers.map((n) => {
    const item: GenerationRequest = { ...req, count: 1 };
    if (axis.id === "speed" && req.voice) item.voice = { ...req.voice, speed: n };
    else if (axis.id === "shift" && req.music) item.music = { ...req.music, shift: n };
    else if (axis.id !== "speed" && axis.id !== "shift") item[axis.id] = n;
    return { value: n, request: item };
  });
}
