import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { createAuthClient } from "better-auth/client";
import { organizationClient } from "better-auth/client/plugins";

const authClient = createAuthClient({ plugins: [oauthProviderClient(), organizationClient()] });
const status = document.querySelector<HTMLElement>("[data-status]");

function showError(error: unknown): void {
  if (status) status.textContent = error instanceof Error ? error.message : "The sign-in request failed. Try again.";
}

document.querySelector<HTMLButtonElement>("[data-google-sign-in]")?.addEventListener("click", async () => {
  if (status) status.textContent = "Opening Google sign-in…";
  try {
    await authClient.signIn.social({ provider: "google" });
  } catch (error) {
    showError(error);
  }
});

document.querySelector<HTMLButtonElement>("[data-consent-accept]")?.addEventListener("click", async () => {
  if (status) status.textContent = "Saving your choice…";
  try {
    await authClient.oauth2.consent({ accept: true });
  } catch (error) {
    showError(error);
  }
});

document.querySelector<HTMLButtonElement>("[data-consent-deny]")?.addEventListener("click", async () => {
  if (status) status.textContent = "Declining the request…";
  try {
    await authClient.oauth2.consent({ accept: false });
  } catch (error) {
    showError(error);
  }
});

const companySelect = document.querySelector("[data-company-select]") as unknown as {
  value: string;
  appendChild(node: unknown): void;
  replaceChildren(...nodes: unknown[]): void;
} | null;
if (companySelect) {
  void authClient.organization.list().then(({ data, error }) => {
    if (error || !data) {
      showError(error ?? new Error("Could not load your Stockroom companies."));
      return;
    }
    companySelect.replaceChildren();
    for (const company of data) {
      const option = document.createElement("option");
      option.value = company.id;
      option.textContent = company.name;
      companySelect.appendChild(option);
    }
  }).catch(showError);
}

document.querySelector<HTMLButtonElement>("[data-company-continue]")?.addEventListener("click", async () => {
  const organizationId = companySelect?.value;
  if (!organizationId) {
    showError(new Error("Choose a company to continue."));
    return;
  }
  if (status) status.textContent = "Continuing securely…";
  try {
    const { error } = await authClient.organization.setActive({ organizationId });
    if (error) throw error;
    await authClient.oauth2.continue({ postLogin: true });
  } catch (error) {
    showError(error);
  }
});
