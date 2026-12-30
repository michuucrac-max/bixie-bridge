import permissionData from "../../python/bixie_bridge/data/permissions.v1.json" with { type: "json" };

function parseMask(value, fieldName) {
  if (typeof value === "bigint") {
    if (value < 0n) throw new TypeError(fieldName + " cannot be negative.");
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isSafeInteger(value) || value < 0) {
      throw new TypeError(fieldName + " must be a non-negative safe integer or decimal string.");
    }
    return BigInt(value);
  }
  if (typeof value === "string" && /^(0|[1-9][0-9]*)$/.test(value.trim())) {
    return BigInt(value.trim());
  }
  throw new TypeError(fieldName + " must be a non-negative decimal bitfield.");
}

function translate(maskValue, sourceField, targetField, nameField) {
  const mask = parseMask(maskValue, "permission bitfield");
  let remaining = mask;
  let bit = 0;
  let target = 0n;
  const translated = [];
  const unsupported = [];
  const mapping = new Map(permissionData.discordToMatador.map(item => [
    item[sourceField],
    { bit: item[targetField], name: item[nameField] }
  ]));

  while (remaining > 0n) {
    if ((remaining & 1n) === 1n) {
      const item = mapping.get(bit);
      if (item) {
        target |= 1n << BigInt(item.bit);
        translated.push(item.name);
      } else {
        unsupported.push("BIT_" + bit);
      }
    }
    remaining >>= 1n;
    bit += 1;
  }

  return { bitfield: target.toString(), translated, unsupported };
}

export function translateDiscordPermissions(value) {
  return translate(value, "discordBit", "matadorBit", "matadorName");
}

export function translateMatadorPermissions(value) {
  return translate(value, "matadorBit", "discordBit", "discordName");
}

export function getPermissionMappings() {
  return permissionData.discordToMatador.map(item => ({ ...item }));
}


/** Inspect permission bits already resolved by a platform-native host. */
export function inspectPermissions(platform, value) {
  if (!["discord", "matador"].includes(platform)) throw new TypeError("platform must be discord or matador.");
  const mask = parseMask(value, "permission bitfield");
  const sourceField = platform === "discord" ? "discordBit" : "matadorBit";
  const nameField = platform === "discord" ? "discordName" : "matadorName";
  const names = new Map(permissionData.discordToMatador.map(item => [item[sourceField], item[nameField]]));
  const granted = [];
  const unsupported = [];
  let remaining = mask;
  let bit = 0;
  while (remaining > 0n) {
    if ((remaining & 1n) === 1n) {
      const name = names.get(bit);
      if (name) granted.push(name);
      else unsupported.push("BIT_" + bit);
    }
    remaining >>= 1n;
    bit += 1;
  }
  return { platform, bitfield: mask.toString(), granted, unsupported };
}

export function evaluatePermissions(platform, actualValue, requiredValue) {
  const actual = parseMask(actualValue, "actual permission bitfield");
  const required = parseMask(requiredValue, "required permission bitfield");
  const missingMask = required & ~actual;
  return {
    platform,
    allowed: (actual & required) === required,
    actual: inspectPermissions(platform, actual),
    required: inspectPermissions(platform, required),
    missing: inspectPermissions(platform, missingMask),
    note: "Compares supplied effective bitfields; it does not resolve platform role hierarchy or channel overwrites."
  };
}
