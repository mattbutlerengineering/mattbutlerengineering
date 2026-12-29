import type { AppModule } from "@mbe/mfe";
import { mountApp } from "./main.js";

/** This app's `./mount` export when the shell hosts it (ADR-084). */
export const mount: AppModule["mount"] = mountApp;
