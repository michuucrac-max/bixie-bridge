import { translateDiscordPermissions, translateMatadorPermissions } from "./permissions.js";

function cleanName(value, fallback = "Imported role") {
  const name = String(value ?? "").trim() || fallback;
  return name.slice(0, 100);
}

export function colourToHex(value) {
  if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) {
    return value === 0 ? null : "#" + (value & 0xffffff).toString(16).padStart(6, "0").toUpperCase();
  }
  if (typeof value !== "string") return null;
  const raw = value.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(raw)) return null;
  return "#" + raw.toUpperCase();
}

export function colourToDiscordInteger(value) {
  const hex = colourToHex(value);
  return hex ? Number.parseInt(hex.slice(1), 16) : 0;
}

export function discordRoleToMatador(role) {
  if (!role || typeof role !== "object") throw new TypeError("A Discord role object is required.");
  const sourcePermissions = role.permissions?.bitfield ?? role.permissions ?? "0";
  const permissions = translateDiscordPermissions(String(sourcePermissions));
  const colour = colourToHex(role.hexColor ?? role.color ?? role.colour ?? 0);
  return {
    payload: {
      name: cleanName(role.name),
      permissions: permissions.bitfield,
      ...(colour ? { color: colour } : {}),
      hoist: Boolean(role.hoist),
      mentionable: Boolean(role.mentionable)
    },
    metadata: {
      source_id: String(role.id ?? ""),
      source_position: Number(role.position) || 0,
      managed: Boolean(role.managed),
      unsupported_permissions: permissions.unsupported
    }
  };
}

export function matadorRoleToDiscord(role) {
  if (!role || typeof role !== "object") throw new TypeError("A Matador role object is required.");
  const permissions = translateMatadorPermissions(String(role.permissions ?? "0"));
  const colour = colourToHex(role.color ?? role.colour);
  return {
    payload: {
      name: cleanName(role.name),
      permissions: permissions.bitfield,
      color: colourToDiscordInteger(colour),
      hoist: Boolean(role.hoist),
      mentionable: Boolean(role.mentionable)
    },
    metadata: {
      source_id: String(role.id ?? ""),
      source_position: Number(role.position) || 0,
      unsupported_permissions: permissions.unsupported
    }
  };
}
