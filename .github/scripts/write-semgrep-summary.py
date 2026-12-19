import json
import os
import sys


def format_semgrep_summary(report_path: str) -> str:
    lines = ["### Semgrep CE SAST"]
    if not os.path.exists(report_path):
        lines.extend(["", "_No Semgrep report generated._"])
        return "\n".join(lines) + "\n"

    with open(report_path, encoding="utf-8") as fh:
        data = json.load(fh)

    results = data.get("results", [])
    lines.extend(["", f"Findings: **{len(results)}**"])
    for item in results[:20]:
        line_num = item.get("start", {}).get("line", "?")
        loc = f"{item.get('path', 'unknown')}:{line_num}"
        msg = item.get("extra", {}).get("message", "")
        lines.append(f"- `{item.get('check_id', 'unknown')}` at `{loc}`: {msg}")
    return "\n".join(lines) + "\n"


def main() -> None:
    report_path = sys.argv[1] if len(sys.argv) > 1 else "semgrep-report.json"
    markdown = format_semgrep_summary(report_path)
    summary_path = os.environ.get("GITHUB_STEP_SUMMARY")
    if summary_path:
        with open(summary_path, "a", encoding="utf-8") as fh:
            fh.write(f"\n{markdown}\n")
    else:
        print(markdown)


if __name__ == "__main__":
    main()
