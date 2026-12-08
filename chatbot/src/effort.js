const levels = {
  none: { label: "Close", icon: "sparkles", detail: "No extra reasoning." },
  thinking: { label: "Enable", icon: "brain", detail: "Turn thinking on." },
  minimal: { label: "Lowest", icon: "effort-low", detail: "Reason as little as possible and answer quickly." },
  low: { label: "Low", icon: "effort-low", detail: "Favor speed. Suited to simple questions." },
  medium: { label: "Medium", icon: "effort-medium", detail: "Balance speed and depth." },
  high: { label: "High", icon: "brain", detail: "Reason more thoroughly. Suited to hard questions." },
  xhigh: { label: "Higher", icon: "search", detail: "Spend more time reasoning. Suited to difficult tasks." },
  max: { label: "Highest", icon: "effort-max", detail: "Use the highest thinking effort this model supports. It can take longer." },
  ultra: { label: "Max", icon: "effort-max", detail: "Use maximum reasoning. It can take longer." },
  ultracode: { label: "Max", icon: "effort-max", detail: "Use this model's ultracode thinking effort. It can take longer." },
};

export function modelEffort(model, value) {
  return model?.efforts?.includes(value) ? value : "";
}

export function knownEffort(value) {
  return typeof value === "string" && Object.hasOwn(levels, value) ? value : "";
}

export function effortOptions(model) {
  return [
    { id: "", label: "Default", icon: "sparkles", detail: "Use this model's default thinking effort." },
    ...(model?.efforts || []).filter(knownEffort).map((id) => ({ id, ...levels[id] })),
  ];
}
