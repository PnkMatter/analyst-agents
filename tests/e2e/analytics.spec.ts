import { expect, test } from "@playwright/test";

test("executes multi-agent query, renders trace, chart, and SQL verification", async ({
  page,
}) => {
  await page.goto("/");

  await expect(page.getByText("LATAM Open Lakehouse · Gold Analytics")).toBeVisible();

  await page.getByRole("button", { name: /LATAM Policy Rates/i }).click();

  await expect(page.getByTestId("agent-trace-panel").first()).toBeVisible();
  await expect(page.getByText(/Verified Analysis/i)).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText(/SQL Ground Truth/i)).toBeVisible();
  await expect(page.getByText(/Chart Agent · Vega-Lite/i)).toBeVisible();
});

test("demonstrates Reviewer Agent catching and correcting a wrong number", async ({
  page,
}) => {
  await page.goto("/");

  await page
    .getByRole("button", { name: /Demo: Reviewer Catches Wrong Number/i })
    .click();

  await expect(page.getByText(/Discrepancy Corrected/i)).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByText(/42\.87%/i)).toBeVisible();
});
