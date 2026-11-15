import re
import pdfplumber
from typing import Dict, Any, List

class GradeCardParser:
    @staticmethod
    def parse(file_path: str) -> Dict[str, Any]:
        records = []
        metadata = {}

        with pdfplumber.open(file_path) as pdf:
            full_text = "\n".join(page.extract_text() or "" for page in pdf.pages)

            # Extract metadata
            branch_match = re.search(r"Branch\s*:\s*([A-Za-z\s]+)", full_text)
            metadata["branch"] = branch_match.group(1).strip() if branch_match else "MECHANICAL ENGINEERING"

            sem_match = re.search(r"Semester\s*:\s*S([1-8])", full_text)
            metadata["semester"] = int(sem_match.group(1)) if sem_match else 1

            # Extract student rows
            # Pattern: NIE22ME004-ANTO P B F F F F P B C 2.0 2.0 0.82 0.82
            row_pattern = re.compile(
                r"(NIE[0-9]{2}[A-Z]{2}[0-9]{3})-([A-Za-z\s\.]+?)\s+([O|A\+|A|B\+|B|C\+|C|D|P|F|S|AB|Absent\s]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)\s+([0-9]+\.[0-9]+)"
            )

            course_codes = ["MAT101", "PHT110", "EST110", "EST100", "EST120", "HUN101", "PHL120", "ESL120"]

            for match in row_pattern.finditer(full_text):
                reg_no = match.group(1).strip()
                name = match.group(2).strip()
                grades = match.group(3).strip().split()
                earned_credits = float(match.group(4))
                cum_credits = float(match.group(5))
                sgpa = float(match.group(6))
                cgpa = float(match.group(7))

                grade_map = {}
                for idx, g in enumerate(grades):
                    code = course_codes[idx] if idx < len(course_codes) else f"SUB_{idx+1}"
                    grade_map[code] = "Absent" if g == "AB" else g

                records.append({
                    "register_number": reg_no,
                    "student_name": name,
                    "grades": grade_map,
                    "earned_credits": earned_credits,
                    "cum_credits": cum_credits,
                    "sgpa": sgpa,
                    "cgpa": cgpa,
                })

        return {
            "metadata": metadata,
            "records": records,
        }
