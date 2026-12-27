import { HelmetProvider } from "react-helmet-async";
import { PageMeta } from "./PageMeta";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import "@fontsource-variable/manrope";
import "./theme.css";
import { Store } from "./features/home/Store";
import { SupportRealtimeProvider } from "./features/support/realtime";
import "./features/home/store.css";
const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 30000, retry: 1 } },
});
createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <BrowserRouter>
        <HelmetProvider>
          <SupportRealtimeProvider>
            <PageMeta />
            <Store />
          </SupportRealtimeProvider>
        </HelmetProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
