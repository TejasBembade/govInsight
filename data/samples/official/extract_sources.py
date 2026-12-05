"""Reproduce upload-ready statistical extracts from the retained PIB HTML.

Uses Python's standard library only. No financial values are synthesized.
Run: python3 data/samples/official/extract_sources.py
"""
import csv
import hashlib
import json
from html.parser import HTMLParser
from pathlib import Path

HERE = Path(__file__).resolve().parent


class TableParser(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables, self.current = [], []
        self.row = self.cell = None
        self.depth = 0

    def handle_starttag(self, tag, attrs):
        if tag == "table":
            if self.depth == 0:
                self.current = []
            self.depth += 1
        if self.depth == 1 and tag == "tr":
            self.row = []
        if self.depth == 1 and tag in ("td", "th"):
            self.cell = []

    def handle_endtag(self, tag):
        if self.depth == 1 and tag in ("td", "th") and self.cell is not None:
            if self.row is not None:
                self.row.append(" ".join("".join(self.cell).split()))
            self.cell = None
        if self.depth == 1 and tag == "tr" and self.row is not None:
            self.current.append(self.row)
            self.row = None
        if tag == "table":
            self.depth -= 1
            if self.depth == 0:
                self.tables.append(self.current)

    def handle_data(self, data):
        if self.cell is not None:
            self.cell.append(data + " ")


def tables(filename):
    parser = TableParser()
    parser.feed((HERE / "originals" / filename).read_text(encoding="utf-8"))
    return parser.tables


def write(filename, rows):
    with (HERE / filename).open("w", newline="", encoding="utf-8") as output:
        csv.writer(output).writerows(rows)


def number(value):
    # Source ND, NR and '-' are missing, never silently converted to zero.
    value = value.replace(",", "").strip()
    return "" if value in ("-", "ND", "NR", "") else value


def extract():
    mgnrega = tables("mgnrega_2289110.html")[1]
    assert "Funds released" in mgnrega[1][2]
    write("mgnrega_original_table.csv", mgnrega)
    rows = [["State", "Financial Year", "Funds Released (crore)"]]
    for row in mgnrega[3:]:
        if len(row) == 7 and row[0].isdigit():
            for year, value in zip(mgnrega[2], row[2:]):
                rows.append([row[1].replace(" *", ""), year, number(value)])
    assert len(rows) == 171
    write("official_mgnrega_releases.csv", rows)

    pmay = tables("pmay_2148477.html")[0]
    assert pmay[0][3] == "Houses Completed"
    write("pmay_original_table.csv", pmay)
    rows = [["State Name", "Reporting Period", "Target Houses", "Houses Sanctioned", "Houses Built"]]
    for row in pmay[1:]:
        if len(row) == 4 and row[0] != "Total":
            # 2025 is a snapshot label, NOT a financial-year achievement.
            rows.append([row[0].rstrip("*"), "2025", *[number(v) for v in row[1:]]])
    assert len(rows) == 35
    write("official_pmay_cumulative_houses.csv", rows)

    jjm = tables("jjm_2111861.html")[6]
    assert jjm[1][:5] == ["Opening Balance", "Fund allocated", "Fund drawn", "Available fund", "Reported utilization"]
    write("jjm_original_table.csv", jjm)
    rows = [["Region", "FY", "Funds Allocated (crore)", "Expenditure (crore)"]]
    aliases = {
        "A&N Islands": "Andaman and Nicobar Islands", "Andhra Pr.": "Andhra Pradesh",
        "Arunachal Pr.": "Arunachal Pradesh", "Himachal Pr.": "Himachal Pradesh",
        "J & K": "Jammu and Kashmir", "Madhya Pr.": "Madhya Pradesh", "Uttar Pr.": "Uttar Pradesh",
    }
    for row in jjm[2:]:
        if len(row) >= 8 and row[0].isdigit():
            # Only CENTRAL SHARE allocation and reported utilization; exclude state share.
            rows.append([aliases.get(row[1], row[1]), "2024-25", number(row[3]), number(row[6])])
    assert len(rows) == 34
    write("official_jjm_central_finances.csv", rows)

    checksums = {p.name: hashlib.sha256(p.read_bytes()).hexdigest()
                 for p in sorted((HERE / "originals").iterdir())
                 if p.suffix in (".html", ".pdf")}
    (HERE / "originals" / "SHA256SUMS.json").write_text(json.dumps(checksums, indent=2) + "\n")
    print("Reproduced 170 MGNREGA release rows, 34 PMAY snapshot rows, 33 JJM finance rows.")


if __name__ == "__main__":
    extract()
