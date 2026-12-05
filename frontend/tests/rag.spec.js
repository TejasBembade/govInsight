import { test, expect } from "@playwright/test";
import { makePdf } from "../../backend/test/pdf-fixture.js";

test.skip(
  process.env.E2E_RAG !== "1",
  "Run with the isolated backend/test/serve-ui.js server and E2E_RAG=1.",
);
const csv = Buffer.from(
  "State,FY,Budget Allocated (INR),Expenditure (INR)\nOdisha,2024-25,1000,200\nKerala,2024-25,500,450\n",
);
const eligibility =
  "Eligibility is restricted to landless rural households. Applicants must reside in the scheme area.";
const doc = (name, pages) => ({
  name,
  mimeType: "application/pdf",
  buffer: makePdf(pages),
});

test("multiple PDF upload, page-cited RAG, combined calculations, persistence and mobile evidence", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  const filename = `rag-scheme-${Date.now()}.csv`;
  await page.goto("/datasets");
  await page
    .getByLabel("CSV file", { exact: true })
    .setInputFiles({ name: filename, mimeType: "text/csv", buffer: csv });
  await page
    .getByLabel("Supporting PDFs (optional)")
    .setInputFiles([
      doc("eligibility.pdf", ["", eligibility]),
      doc("application.pdf", [
        "Applications are submitted to the village office with proof of residence.",
      ]),
    ]);
  const pending = page.waitForResponse((response) =>
    response.url().endsWith("/workspace/uploads"),
  );
  await page.getByRole("button", { name: "Upload CSV", exact: true }).click();
  const uploaded = await (await pending).json();
  expect(uploaded.documents).toHaveLength(2);
  expect(
    uploaded.documents.every((item) => item.status === "ready"),
  ).toBeTruthy();
  await expect(
    page.getByRole("heading", { name: `${filename} review`, exact: true }),
  ).toBeVisible();
  await expect(page.locator(".document-row")).toHaveCount(2);
  await expect(page.locator(".document-row").first()).toContainText(
    "Ready for questions",
  );
  const denied = await page.request.post("/api/workspace/documents/list", {
    data: { dataset_id: uploaded.id },
  });
  expect(denied.status()).toBe(403);
  await page.reload();
  await expect(page.locator(".document-row")).toHaveCount(2);
  await page
    .getByLabel("Add supporting PDFs")
    .setInputFiles(
      doc("fund-use.pdf", [
        "Scheme funds must be used for approved rural works.",
      ]),
    );
  await page.getByRole("button", { name: "Add PDFs", exact: true }).click();
  await expect(page.locator(".document-row")).toHaveCount(3);
  await page
    .getByRole("link", { name: "Ask about this CSV", exact: true })
    .click();
  await expect(page.locator(".selected-dataset")).toContainText(
    "3 supporting PDFs",
  );
  await page
    .getByLabel("Ask about this dataset")
    .fill("Who is eligible for this scheme?");
  await page.getByRole("button", { name: "Send question" }).click();
  const answers = page.locator(".chat-message.assistant");
  await expect(answers.last()).toContainText("landless rural households");
  await expect(answers.last().locator(".answer-source")).toContainText(
    "eligibility.pdf · p. 2",
  );
  await answers
    .last()
    .getByText(/View PDF evidence/)
    .click();
  await expect(answers.last().locator(".pdf-passage").first()).toContainText(
    "Page 2",
  );
  await page
    .getByLabel("Ask about this dataset")
    .fill(
      "What is total expenditure and explain the scheme eligibility criteria?",
    );
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(answers.last()).toContainText("650");
  await expect(answers.last()).toContainText("landless");
  await expect(answers.last().locator(".answer-source")).toContainText(
    filename,
  );
  await answers
    .last()
    .getByText("View calculated evidence", { exact: true })
    .click();
  await expect(answers.last().locator("table")).toContainText("650");
  await page.screenshot({
    path: "test-results/rag-assistant-desktop.png",
    fullPage: true,
  });
  const notification = page.getByRole("button", {
    name: "Dismiss notification",
  });
  if (await notification.isVisible()) await notification.click();
  await page.setViewportSize({ width: 390, height: 844 });
  await answers
    .last()
    .getByText(/View PDF evidence/)
    .click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "test-results/rag-assistant-mobile.png",
    fullPage: true,
  });
  await page
    .getByRole("link", { name: "Manage supporting PDFs", exact: true })
    .click();
  await expect(page.locator(".document-row")).toHaveCount(3);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBeTruthy();
  await page.screenshot({
    path: "test-results/rag-documents-mobile.png",
    fullPage: true,
  });
  expect(errors).toEqual([]);
});

test("invalid supporting PDF reports its error while the uploaded CSV remains usable", async ({
  page,
}) => {
  const filename = `rag-bad-pdf-${Date.now()}.csv`;
  await page.goto("/datasets");
  await page
    .getByLabel("CSV file", { exact: true })
    .setInputFiles({ name: filename, mimeType: "text/csv", buffer: csv });
  await page.getByLabel("Supporting PDFs (optional)").setInputFiles({
    name: "broken.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("not a PDF"),
  });
  await page.getByRole("button", { name: "Upload CSV", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("not a valid PDF");
  await expect(
    page.getByRole("heading", { name: `${filename} review`, exact: true }),
  ).toBeVisible();
  await expect(page.locator(".quality-strip")).toContainText("2 rows");
  await page
    .getByRole("link", { name: "Ask about this CSV", exact: true })
    .click();
  await page
    .getByLabel("Ask about this dataset")
    .fill("What is total expenditure?");
  await page.getByRole("button", { name: "Send question" }).click();
  await expect(page.locator(".chat-message.assistant")).toContainText("650");
  await expect(page.locator(".answer-source")).toContainText(filename);
});
