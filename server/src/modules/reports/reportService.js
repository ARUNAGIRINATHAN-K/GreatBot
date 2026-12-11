import PDFDocument from "pdfkit";
import {
    Document,
    HeadingLevel,
    Packer,
    Paragraph,
    Table,
    TableCell,
    TableRow,
    TextRun,
    WidthType,
} from "docx";
import { repos } from "../../db/repositories.js";
import { saveBinaryFile, deleteUserFile } from "../files/fileService.js";
import { recordActivity } from "../activity/activityService.js";
import { emitToUser } from "../../sockets/socketServer.js";
import { getMimeType } from "../../utils/files.js";

function escapeHtml(str) {
    return String(str ?? "")
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;")
        .replace(/'/g, "&#39;");
}

function sanitizeSafeUrl(url) {
    try {
        const parsed = new URL(String(url || ""));
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
            return parsed.href;
        }
        return "";
    } catch {
        return "";
    }
}

function escapeCsvCell(value) {
    const str = String(value ?? "");
    if (/[",\r\n]/.test(str)) {
        return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
}

export function renderReportMarkdown(report) {
    const lines = [];
    lines.push(`# ${report.title}`);
    lines.push("");

    const meta = report.generationMetadata || {};
    const metaItems = [];
    if (meta.generatedAt) metaItems.push(`Generated: ${meta.generatedAt}`);
    if (meta.agentName) metaItems.push(`Agent: ${meta.agentName}`);
    if (report.format) metaItems.push(`Format: ${String(report.format).toUpperCase()}`);
    if (metaItems.length) {
        lines.push(`> ${metaItems.join(" | ")}`);
        lines.push("");
    }

    if (report.executiveSummary) {
        lines.push("## Executive Summary");
        lines.push("");
        lines.push(report.executiveSummary);
        lines.push("");
    }

    for (const sec of report.sections || []) {
        if (!sec?.heading && !sec?.content) continue;
        lines.push(`## ${sec.heading || "Section"}`);
        lines.push("");
        if (sec.content) {
            lines.push(sec.content);
            lines.push("");
        }
    }

    for (const tbl of report.tables || []) {
        if (!Array.isArray(tbl?.headers) || tbl.headers.length === 0) continue;
        if (tbl.title) {
            lines.push(`### ${tbl.title}`);
            lines.push("");
        }
        lines.push(`| ${tbl.headers.map((h) => String(h).replace(/\|/g, "\\|")).join(" | ")} |`);
        lines.push(`| ${tbl.headers.map(() => "---").join(" | ")} |`);
        for (const row of tbl.rows || []) {
            const cells = tbl.headers.map((_, idx) => String(row?.[idx] ?? "").replace(/\|/g, "\\|"));
            lines.push(`| ${cells.join(" | ")} |`);
        }
        lines.push("");
    }

    if (Array.isArray(report.findings) && report.findings.length > 0) {
        lines.push("## Key Findings");
        lines.push("");
        for (const finding of report.findings) {
            lines.push(`- ${finding}`);
        }
        lines.push("");
    }

    if (report.conclusions) {
        lines.push("## Conclusions");
        lines.push("");
        lines.push(report.conclusions);
        lines.push("");
    }

    if (Array.isArray(report.references) && report.references.length > 0) {
        lines.push("## Sources & Citations");
        lines.push("");
        report.references.forEach((ref, i) => {
            const label = typeof ref === "string" ? ref : ref.title || ref.url || `Source ${i + 1}`;
            const safeUrl = typeof ref === "string" ? sanitizeSafeUrl(ref) : sanitizeSafeUrl(ref.url);
            if (safeUrl) {
                lines.push(`${i + 1}. [${label}](${safeUrl})`);
            } else {
                lines.push(`${i + 1}. ${label}`);
            }
        });
        lines.push("");
    }

    return lines.join("\n").trim() + "\n";
}

function renderReportHtml(report) {
    const sectionsHtml = (report.sections || [])
        .map(
            (s) =>
                `<section><h2>${escapeHtml(s.heading || "Section")}</h2><p>${escapeHtml(s.content || "").replace(/\n/g, "<br/>")}</p></section>`
        )
        .join("\n");

    const tablesHtml = (report.tables || [])
        .filter((t) => Array.isArray(t?.headers) && t.headers.length > 0)
        .map((t) => {
            const head = t.headers.map((h) => `<th>${escapeHtml(h)}</th>`).join("");
            const rows = (t.rows || [])
                .map((r) => `<tr>${t.headers.map((_, i) => `<td>${escapeHtml(r?.[i] ?? "")}</td>`).join("")}</tr>`)
                .join("");
            return `<section>${t.title ? `<h3>${escapeHtml(t.title)}</h3>` : ""}<table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table></section>`;
        })
        .join("\n");

    const findingsHtml =
        report.findings?.length > 0
            ? `<section><h2>Key Findings</h2><ul>${report.findings.map((f) => `<li>${escapeHtml(f)}</li>`).join("")}</ul></section>`
            : "";

    const refsHtml =
        report.references?.length > 0
            ? `<section><h2>Sources &amp; Citations</h2><ol>${report.references
                  .map((r, i) => {
                      const title = typeof r === "string" ? r : r.title || r.url || `Source ${i + 1}`;
                      const safeUrl = typeof r === "string" ? sanitizeSafeUrl(r) : sanitizeSafeUrl(r.url);
                      return safeUrl
                          ? `<li><a href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(title)}</a></li>`
                          : `<li>${escapeHtml(title)}</li>`;
                  })
                  .join("")}</ol></section>`
            : "";

    return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(report.title)}</title>
  <style>
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #18181b; max-width: 860px; margin: 40px auto; padding: 0 24px; line-height: 1.65; }
    h1 { font-size: 28px; margin-bottom: 6px; border-bottom: 2px solid #e4e4e7; padding-bottom: 10px; }
    h2 { font-size: 20px; margin-top: 28px; color: #27272a; }
    .meta { font-size: 13px; color: #52525b; margin-bottom: 24px; }
    table { width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 14px; }
    th, td { border: 1px solid #d4d4d8; padding: 8px 10px; text-align: left; }
    th { background: #f4f4f5; }
  </style>
</head>
<body>
  <h1>${escapeHtml(report.title)}</h1>
  <div class="meta">Generated ${escapeHtml(report.generationMetadata?.generatedAt || new Date().toISOString())}${report.generationMetadata?.agentName ? ` · Agent: ${escapeHtml(report.generationMetadata.agentName)}` : ""}</div>
  ${report.executiveSummary ? `<section><h2>Executive Summary</h2><p>${escapeHtml(report.executiveSummary).replace(/\n/g, "<br/>")}</p></section>` : ""}
  ${sectionsHtml}
  ${tablesHtml}
  ${findingsHtml}
  ${report.conclusions ? `<section><h2>Conclusions</h2><p>${escapeHtml(report.conclusions).replace(/\n/g, "<br/>")}</p></section>` : ""}
  ${refsHtml}
</body>
</html>`;
}

function renderReportCsv(report) {
    const firstTable = (report.tables || []).find((t) => Array.isArray(t?.headers) && t.headers.length > 0);
    if (firstTable) {
        const lines = [firstTable.headers.map(escapeCsvCell).join(",")];
        for (const row of firstTable.rows || []) {
            lines.push(firstTable.headers.map((_, idx) => escapeCsvCell(row?.[idx] ?? "")).join(","));
        }
        return lines.join("\n") + "\n";
    }

    const lines = ["Section,Content"];
    lines.push([escapeCsvCell("Title"), escapeCsvCell(report.title)].join(","));
    if (report.executiveSummary) {
        lines.push([escapeCsvCell("Executive Summary"), escapeCsvCell(report.executiveSummary)].join(","));
    }
    for (const s of report.sections || []) {
        lines.push([escapeCsvCell(s.heading || "Section"), escapeCsvCell(s.content || "")].join(","));
    }
    for (const f of report.findings || []) {
        lines.push([escapeCsvCell("Finding"), escapeCsvCell(f)].join(","));
    }
    if (report.conclusions) {
        lines.push([escapeCsvCell("Conclusions"), escapeCsvCell(report.conclusions)].join(","));
    }
    for (const ref of report.references || []) {
        const label = typeof ref === "string" ? ref : `${ref.title || ""} (${ref.url || ""})`.trim();
        lines.push([escapeCsvCell("Reference"), escapeCsvCell(label)].join(","));
    }
    return lines.join("\n") + "\n";
}

function renderReportPdfBuffer(report) {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({ margin: 50, size: "A4" });
        const chunks = [];
        doc.on("data", (c) => chunks.push(c));
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);

        doc.fontSize(20).font("Helvetica-Bold").text(report.title || "Research Report");
        doc.moveDown(0.3);
        doc.fontSize(9)
            .font("Helvetica")
            .fillColor("#555555")
            .text(
                `Generated: ${report.generationMetadata?.generatedAt || new Date().toISOString()}${
                    report.generationMetadata?.agentName ? `  |  Agent: ${report.generationMetadata.agentName}` : ""
                }`
            );
        doc.fillColor("#000000").moveDown(1);

        if (report.executiveSummary) {
            doc.fontSize(14).font("Helvetica-Bold").text("Executive Summary");
            doc.moveDown(0.3);
            doc.fontSize(10.5).font("Helvetica").text(report.executiveSummary);
            doc.moveDown(0.8);
        }

        for (const sec of report.sections || []) {
            doc.fontSize(13).font("Helvetica-Bold").text(sec.heading || "Section");
            doc.moveDown(0.25);
            doc.fontSize(10.5).font("Helvetica").text(sec.content || "");
            doc.moveDown(0.8);
        }

        for (const tbl of report.tables || []) {
            if (!Array.isArray(tbl?.headers) || tbl.headers.length === 0) continue;
            if (tbl.title) {
                doc.fontSize(12).font("Helvetica-Bold").text(tbl.title);
                doc.moveDown(0.2);
            }
            doc.fontSize(9.5).font("Helvetica-Bold").text(tbl.headers.join("  |  "));
            doc.font("Helvetica");
            for (const row of tbl.rows || []) {
                doc.text(tbl.headers.map((_, i) => String(row?.[i] ?? "")).join("  |  "));
            }
            doc.moveDown(0.8);
        }

        if (report.findings?.length > 0) {
            doc.fontSize(13).font("Helvetica-Bold").text("Key Findings");
            doc.moveDown(0.25);
            doc.fontSize(10.5).font("Helvetica");
            for (const f of report.findings) {
                doc.text(`• ${f}`);
            }
            doc.moveDown(0.8);
        }

        if (report.conclusions) {
            doc.fontSize(13).font("Helvetica-Bold").text("Conclusions");
            doc.moveDown(0.25);
            doc.fontSize(10.5).font("Helvetica").text(report.conclusions);
            doc.moveDown(0.8);
        }

        if (report.references?.length > 0) {
            doc.fontSize(13).font("Helvetica-Bold").text("Sources & Citations");
            doc.moveDown(0.25);
            doc.fontSize(9.5).font("Helvetica");
            report.references.forEach((ref, i) => {
                const label = typeof ref === "string" ? ref : `${ref.title || "Source"} — ${ref.url || ""}`;
                doc.text(`${i + 1}. ${label}`);
            });
        }

        doc.end();
    });
}

async function renderReportDocxBuffer(report) {
    const children = [
        new Paragraph({
            text: report.title || "Research Report",
            heading: HeadingLevel.TITLE,
        }),
        new Paragraph({
            children: [
                new TextRun({
                    text: `Generated: ${report.generationMetadata?.generatedAt || new Date().toISOString()}${
                        report.generationMetadata?.agentName ? ` | Agent: ${report.generationMetadata.agentName}` : ""
                    }`,
                    italics: true,
                    size: 18,
                }),
            ],
        }),
    ];

    if (report.executiveSummary) {
        children.push(new Paragraph({ text: "Executive Summary", heading: HeadingLevel.HEADING_1 }));
        children.push(new Paragraph({ text: report.executiveSummary }));
    }

    for (const sec of report.sections || []) {
        children.push(new Paragraph({ text: sec.heading || "Section", heading: HeadingLevel.HEADING_1 }));
        children.push(new Paragraph({ text: sec.content || "" }));
    }

    for (const tbl of report.tables || []) {
        if (!Array.isArray(tbl?.headers) || tbl.headers.length === 0) continue;
        if (tbl.title) {
            children.push(new Paragraph({ text: tbl.title, heading: HeadingLevel.HEADING_2 }));
        }
        const rows = [
            new TableRow({
                children: tbl.headers.map(
                    (h) =>
                        new TableCell({
                            children: [new Paragraph({ children: [new TextRun({ text: String(h), bold: true })] })],
                        })
                ),
            }),
            ...(tbl.rows || []).map(
                (r) =>
                    new TableRow({
                        children: tbl.headers.map(
                            (_, i) =>
                                new TableCell({
                                    children: [new Paragraph({ text: String(r?.[i] ?? "") })],
                                })
                        ),
                    })
            ),
        ];
        children.push(new Table({ width: { size: 100, type: WidthType.PERCENTAGE }, rows }));
    }

    if (report.findings?.length > 0) {
        children.push(new Paragraph({ text: "Key Findings", heading: HeadingLevel.HEADING_1 }));
        for (const f of report.findings) {
            children.push(new Paragraph({ text: f, bullet: { level: 0 } }));
        }
    }

    if (report.conclusions) {
        children.push(new Paragraph({ text: "Conclusions", heading: HeadingLevel.HEADING_1 }));
        children.push(new Paragraph({ text: report.conclusions }));
    }

    if (report.references?.length > 0) {
        children.push(new Paragraph({ text: "Sources & Citations", heading: HeadingLevel.HEADING_1 }));
        report.references.forEach((ref, i) => {
            const label = typeof ref === "string" ? ref : `${ref.title || "Source"} — ${ref.url || ""}`;
            children.push(new Paragraph({ text: `${i + 1}. ${label}` }));
        });
    }

    const doc = new Document({
        sections: [{ children }],
    });
    return Packer.toBuffer(doc);
}

export async function createStructuredReport({
    userId,
    agentId = null,
    taskId = null,
    conversationId = null,
    title,
    format = "md",
    folder = "research",
    tags = [],
    executiveSummary = "",
    sections = [],
    tables = [],
    findings = [],
    references = [],
    conclusions = "",
    rawContent = "",
    generationMetadata = {},
}) {
    const normalizedFormat = ["md", "pdf", "docx", "csv", "json", "html"].includes(String(format).toLowerCase())
        ? String(format).toLowerCase()
        : "md";

    const normalizedSections =
        Array.isArray(sections) && sections.length > 0
            ? sections.map((s) => ({
                  heading: String(s?.heading || s?.title || "Section").slice(0, 200),
                  content: String(s?.content || s?.body || ""),
              }))
            : rawContent
            ? [{ heading: "Report Content", content: String(rawContent) }]
            : [];

    const normalizedMeta = {
        generatedAt: new Date().toISOString(),
        format: normalizedFormat,
        ...generationMetadata,
    };

    const reportDraft = {
        title: String(title || "Untitled Report").trim().slice(0, 200),
        format: normalizedFormat,
        executiveSummary: String(executiveSummary || ""),
        sections: normalizedSections,
        tables: Array.isArray(tables) ? tables : [],
        findings: Array.isArray(findings) ? findings.map((f) => String(f)) : [],
        references: Array.isArray(references) ? references : [],
        conclusions: String(conclusions || ""),
        generationMetadata: normalizedMeta,
    };

    const markdownPreview = renderReportMarkdown(reportDraft);

    let buffer;
    if (normalizedFormat === "pdf") {
        buffer = await renderReportPdfBuffer(reportDraft);
    } else if (normalizedFormat === "docx") {
        buffer = await renderReportDocxBuffer(reportDraft);
    } else if (normalizedFormat === "html") {
        buffer = Buffer.from(renderReportHtml(reportDraft), "utf8");
    } else if (normalizedFormat === "csv") {
        buffer = Buffer.from(renderReportCsv(reportDraft), "utf8");
    } else if (normalizedFormat === "json") {
        buffer = Buffer.from(JSON.stringify(reportDraft, null, 2), "utf8");
    } else {
        buffer = Buffer.from(markdownPreview, "utf8");
    }

    const reportRecord = await repos.reports.create({
        userId: String(userId),
        agentId: agentId ? String(agentId) : null,
        taskId: taskId ? String(taskId) : null,
        title: reportDraft.title,
        format: normalizedFormat,
        folder: String(folder || "research").trim().slice(0, 80) || "research",
        tags: Array.isArray(tags) ? tags.map((t) => String(t).trim().slice(0, 40)).filter(Boolean).slice(0, 12) : [],
        executiveSummary: reportDraft.executiveSummary,
        sections: reportDraft.sections,
        tables: reportDraft.tables,
        findings: reportDraft.findings,
        references: reportDraft.references,
        conclusions: reportDraft.conclusions,
        markdownPreview,
        generationMetadata: normalizedMeta,
    });

    const slug = reportDraft.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^_+|_+$/g, "")
        .slice(0, 64);

    const fileRecord = await saveBinaryFile({
        userId,
        agentId,
        taskId,
        conversationId,
        reportId: reportRecord._id,
        filename: `${slug || "report"}.${normalizedFormat}`,
        format: normalizedFormat,
        mimeType: getMimeType(normalizedFormat),
        buffer,
        category: "report",
        folder: reportRecord.folder,
        tags: reportRecord.tags,
        sourceType: "report_export",
    });

    const updatedReport = await repos.reports.updateOne(
        { _id: reportRecord._id, userId: String(userId) },
        { $set: { fileId: fileRecord._id } }
    );

    const hydrated = {
        ...updatedReport,
        file: {
            _id: fileRecord._id,
            originalName: fileRecord.originalName,
            size: fileRecord.size,
            format: fileRecord.format,
            downloadUrl: `/api/v1/files/${fileRecord._id}/download`,
        },
    };

    emitToUser(userId, "report:created", hydrated);
    await recordActivity({
        userId,
        agentId,
        taskId,
        eventType: "report.generated",
        status: "completed",
        severity: "success",
        description: `Generated ${normalizedFormat.toUpperCase()} report "${reportDraft.title}"`,
        metadata: { reportId: reportRecord._id, fileId: fileRecord._id, format: normalizedFormat },
    });

    return { report: hydrated, file: fileRecord };
}

export async function deleteStructuredReport(userId, reportId) {
    const report = await repos.reports.findOne({ _id: String(reportId), userId: String(userId) });
    if (!report) return false;
    if (report.fileId) {
        await deleteUserFile(userId, report.fileId).catch(() => {});
    }
    await repos.reports.deleteOne({ _id: String(reportId), userId: String(userId) });
    return true;
}
