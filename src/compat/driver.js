const PLATFORMS = new Set(["discord", "matador"]);

export class BridgeDriverError extends Error {
  constructor(message, { operation = null, cause = undefined } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = "BridgeDriverError";
    this.operation = operation;
  }
}

/**
 * Driver contract for destination SDK/API implementations.
 * A non-empty capabilities list is enforced; an empty list leaves validation to the driver.
 */
export class CallbackDriver {
  constructor({ platform, connect, disconnect = async () => {}, request, capabilities = [] } = {}) {
    if (!PLATFORMS.has(platform)) throw new TypeError("A driver platform must be 'discord' or 'matador'.");
    if (typeof connect !== "function" || typeof request !== "function") {
      throw new TypeError("CallbackDriver requires connect() and request() callbacks.");
    }
    if (typeof disconnect !== "function") throw new TypeError("disconnect must be a function.");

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
    // Mark connected before subscribing to events: a driver may emit an event
    // during startup and its handler may immediately call back into the driver.
    this.connected = true;
    try {
      await this._connect(context);
    } catch (error) {
      this.connected = false;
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
    if (!this.connected) throw new BridgeDriverError("The platform driver is not connected.", { operation });
    const name = String(operation || "").trim();
    if (!name) throw new TypeError("An operation name is required.");
    if (this.capabilities.size && !this.capabilities.has(name)) {
      throw new BridgeDriverError("The driver does not declare support for: " + name, { operation: name });
    }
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
