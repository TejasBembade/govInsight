import { useEffect, useState } from "react";
import { api, errorText } from "./api";

export function useResource(path, payload, enabled = true) {
  const method = payload === undefined ? "get" : "post";
  const key = `${path}:${JSON.stringify(payload)}`;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({
    key: "",
    data: null,
    loading: true,
    error: "",
  });

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    setState({ key, data: null, loading: true, error: "" });
    const request =
      method === "get"
        ? api.get(path, { signal: controller.signal })
        : api.post(path, payload, { signal: controller.signal });
    request
      .then(({ data }) => {
        if (!controller.signal.aborted)
          setState({ key, data, loading: false, error: "" });
      })
      .catch((error) => {
        if (!controller.signal.aborted)
          setState({
            key,
            data: null,
            loading: false,
            error: errorText(error),
          });
      });
    return () => controller.abort();
  }, [path, key, enabled, attempt]);

  return {
    data: enabled && state.key === key ? state.data : null,
    loading: enabled && (state.key !== key || state.loading),
    error: enabled && state.key === key ? state.error : "",
    retry: () => setAttempt((value) => value + 1),
  };
}
