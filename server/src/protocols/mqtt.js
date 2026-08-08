import { connect } from "mqtt";
import { setControllerState, updateMqttState } from "../devices/store.js";

function normalizeTopic(topic) {
  if (typeof topic !== "string" || !topic.trim()) throw new TypeError("MQTT topic is required");
  return topic.trim();
}

function parsePayload(buffer) {
  const raw = Buffer.isBuffer(buffer) ? buffer.toString("utf8") : String(buffer ?? "");
  if (!raw) return { raw, value: "" };
  try {
    return { raw, value: JSON.parse(raw) };
  } catch {
    return { raw, value: raw };
  }
}

function toPublishPayload(payload) {
  if (Buffer.isBuffer(payload) || typeof payload === "string") return payload;
  if (payload == null) return "";
  return JSON.stringify(payload);
}

export class MqttAdapter {
  constructor(config, dependencies = {}) {
    this.config = config;
    this.connectFn = dependencies.connectFn || connect;
    this.client = null;
    this.subscriptions = new Map();
  }

  async start() {
    if (!this.config.enabled) {
      setControllerState("mqtt", { status: "disabled", operation: null, url: this.config.url });
      return;
    }
    if (this.client) return;

    setControllerState("mqtt", {
      status: "starting",
      operation: null,
      url: this.config.url,
      clientId: this.config.clientId,
      subscriptions: [...this.subscriptions.values()],
    });

    const client = this.connectFn(this.config.url, {
      username: this.config.username || undefined,
      password: this.config.password || undefined,
      clientId: this.config.clientId,
      keepalive: this.config.keepalive,
      connectTimeout: this.config.connectTimeout,
      clean: true,
      reconnectPeriod: this.config.reconnectPeriod,
    });

    await new Promise((resolve, reject) => {
      const onConnect = () => {
        client.off("error", onError);
        resolve();
      };
      const onError = (error) => {
        client.off("connect", onConnect);
        reject(error);
      };
      client.once("connect", onConnect);
      client.once("error", onError);
    });

    this.client = client;
    this.attachClientEvents(client);

    for (const subscription of this.config.subscriptions) {
      await this.subscribe(subscription.topic, subscription.qos);
    }

    setControllerState("mqtt", {
      status: "ready",
      operation: null,
      error: null,
      url: this.config.url,
      clientId: this.config.clientId,
      subscriptions: [...this.subscriptions.values()],
    });
  }

  attachClientEvents(client) {
    client.on("message", (topic, payload, packet) => {
      const { raw, value } = parsePayload(payload);
      updateMqttState(topic, value, { raw, qos: packet.qos, retain: packet.retain });
    });

    client.on("reconnect", () => {
      setControllerState("mqtt", {
        status: "starting",
        operation: null,
        url: this.config.url,
        subscriptions: [...this.subscriptions.values()],
      });
    });

    client.on("connect", () => {
      setControllerState("mqtt", {
        status: "ready",
        operation: null,
        error: null,
        url: this.config.url,
        clientId: this.config.clientId,
        subscriptions: [...this.subscriptions.values()],
      });
    });

    client.on("error", (error) => {
      setControllerState("mqtt", { status: "error", error: error.message });
    });

    client.on("close", () => {
      if (!this.client) return;
      setControllerState("mqtt", {
        status: "stopped",
        operation: null,
        url: this.config.url,
        subscriptions: [...this.subscriptions.values()],
      });
    });
  }

  getConnectedClient() {
    if (!this.client) throw new Error("MQTT client is not connected");
    return this.client;
  }

  async sendCommand(topic, payload, options = {}) {
    const client = this.getConnectedClient();
    const normalizedTopic = normalizeTopic(topic);
    const publishPayload = toPublishPayload(payload);
    const qos = Number.isInteger(options.qos) ? options.qos : 0;
    const retain = Boolean(options.retain);

    await new Promise((resolve, reject) => {
      client.publish(normalizedTopic, publishPayload, { qos, retain }, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    return { accepted: true, topic: normalizedTopic, qos, retain };
  }

  async subscribe(topic, qos = 0) {
    const client = this.getConnectedClient();
    const normalizedTopic = normalizeTopic(topic);
    const normalizedQos = Number.isInteger(Number(qos)) ? Number(qos) : 0;

    const granted = await new Promise((resolve, reject) => {
      client.subscribe(normalizedTopic, { qos: normalizedQos }, (error, entries) => {
        if (error) reject(error);
        else resolve(entries || []);
      });
    });

    for (const entry of granted) {
      this.subscriptions.set(entry.topic, { topic: entry.topic, qos: entry.qos });
    }
    setControllerState("mqtt", {
      subscriptions: [...this.subscriptions.values()],
    });
    return { subscribed: true, granted: [...this.subscriptions.values()] };
  }

  async unsubscribe(topic) {
    const client = this.getConnectedClient();
    const normalizedTopic = normalizeTopic(topic);

    await new Promise((resolve, reject) => {
      client.unsubscribe(normalizedTopic, (error) => {
        if (error) reject(error);
        else resolve();
      });
    });

    this.subscriptions.delete(normalizedTopic);
    setControllerState("mqtt", {
      subscriptions: [...this.subscriptions.values()],
    });
    return { unsubscribed: true, topic: normalizedTopic, granted: [...this.subscriptions.values()] };
  }

  listSubscriptions() {
    return [...this.subscriptions.values()];
  }

  async stop() {
    const client = this.client;
    this.client = null;
    this.subscriptions.clear();
    if (client) {
      await new Promise((resolve) => client.end(true, {}, resolve));
    }
    setControllerState("mqtt", {
      status: "stopped",
      operation: null,
      url: this.config.url,
      subscriptions: [],
    });
  }
}

