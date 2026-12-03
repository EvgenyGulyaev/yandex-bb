import type {
  SmartHomeAction,
  SmartHomeCapability,
} from "../shared/schema";

export function applyActions(
  capabilities: SmartHomeCapability[],
  actions: SmartHomeAction[],
): SmartHomeCapability[] {
  let next = capabilities;
  for (const action of actions) {
    next = next.map((capability) => applyAction(capability, action));
  }
  return next;
}

function applyAction(
  capability: SmartHomeCapability,
  action: SmartHomeAction,
): SmartHomeCapability {
  switch (action.kind) {
    case "on_off":
      return capability.kind === "on_off" ? { ...capability, on: action.on } : capability;
    case "brightness":
      return capability.kind === "brightness"
        ? { ...capability, value: action.value }
        : capability;
    case "temperature_k":
      return capability.kind === "temperature_k"
        ? { ...capability, value: action.value }
        : capability;
    case "color_rgb":
      return capability.kind === "color_rgb"
        ? { ...capability, value: action.value }
        : capability;
    case "color_hsv":
      return capability.kind === "color_hsv"
        ? { ...capability, value: { h: action.h, s: action.s, v: action.v } }
        : capability;
    case "color_scene":
      return capability.kind === "color_scene"
        ? { ...capability, value: action.scene }
        : capability;
    case "range":
      return capability.kind === "range" && capability.instance === action.instance
        ? { ...capability, value: action.value }
        : capability;
    case "mode":
      return capability.kind === "mode" && capability.instance === action.instance
        ? { ...capability, value: action.value }
        : capability;
    case "toggle":
      return capability.kind === "toggle" && capability.instance === action.instance
        ? { ...capability, value: action.value }
        : capability;
  }
}
