import axios from "axios";

export const SUPERMERCADO_CONTAINER = process.env.SUPERMERCADO_CONTAINER || "supermercado-backend";
export const FLIGHTS_CONTAINER = process.env.FLIGHTS_CONTAINER || "flights-backend";

export async function dockerAction(action: "start" | "stop", container?: string): Promise<void> {
  const target = container ?? SUPERMERCADO_CONTAINER;
  await axios({
    method: "post",
    socketPath: "/var/run/docker.sock",
    url: `http://unix/containers/${target}/${action}`,
    timeout: 10000,
  }).catch(() => {});
}
