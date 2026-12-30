const PLATFORMS = new Set(["discord", "matador"]);

/**
 * Contract for a platform driver used by the compatibility runtime.
 * Drivers own authentication, native SDK clients, event normalization and API calls.
 */
export class BridgeDriverError extends Error {
  constructor(message, { operation = null, cause = undefined } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "BridgeDriverError";
    this.operation = operation;
  }
}

export class CallbackDriver {
  constructor({ platform, connect, disconnect = async () => {}, request, capabilities = [] } = {}) {
    if (!PLATFORMS.has(platform)) {
      throw new TypeError("A driver platform must be 'discord' or 'matador'.");
    }
    if (typeof connect !== "function" || typeof request !== "function") {
      throw new TypeError("CallbackDriver requires connect() and request() callbacks.");
    }
    if (typeof disconnect !== "function") {
      throw new TypeError("disconnect must be a function.");
    }

    this.platform = platform;
    this.capabilities = new Set(capabilities.map(String));
    this._connect = connect;
    this._disconnect = disconnect;
    this._request = request;
    this.connected = false;
  }

  supports(capability) {
    return this.capabilities.has(String(capability));
  }

  async connect(context) {
    if (this.connected) return;
    try {
      await this._connect(context);
      this.connected = true;
    } catch (error) {
      throw new BridgeDriverError("The " + this.platform + " driver could not connect.", {
        operation: "connect",
        cause: error
      });
    }
  }

  async disconnect() {
    if (!this.connected) return;
    try {
      await this._disconnect();
    } finally {
      this.connected = false;
    }
  }

  async request(operation, payload = {}) {
    if (!this.connected) {
      throw new BridgeDriverError("The platform driver is not connected.", { operation });
    }
    const name = String(operation || "").trim();
    if (!name) throw new TypeError("An operation name is required.");
    try {
      return await this._request(name, payload);
    } catch (error) {
      throw new BridgeDriverError("Platform operation failed: " + name, {
        operation: name,
        cause: error
      });
    }
  }
}
