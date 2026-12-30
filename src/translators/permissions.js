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
