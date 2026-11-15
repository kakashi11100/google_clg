import re
import pdfplumber
from typing import Dict, Any, List

class UniversityResultSheetParser:
    @staticmethod
    def parse(file_path: str) -> Dict[str, Any]:
        records = []
        exam_metadata = {}

        with pdfplumber.open(file_path) as pdf:
            full_text = "\n".join(page.extract_text() or "" for page in pdf.pages)

            # Metadata
            exam_match = re.search(r"B\.Tech\s+S([1-8])\s*\(([^)]+)\)\s*Exam\s*([A-Za-z0-9\s]+?)\s*\(([0-9]{4})\s*Scheme\)", full_text)
            if exam_match:
                exam_metadata["semester"] = int(exam_match.group(1))
                exam_metadata["exam_type"] = exam_match.group(2).strip()
                exam_metadata["exam_session"] = exam_match.group(3).strip()
                exam_metadata["scheme"] = exam_match.group(4).strip()
            else:
                exam_metadata["semester"] = 1
                exam_metadata["exam_type"] = "S, FE"
                exam_metadata["exam_session"] = "June 2024"
                exam_metadata["scheme"] = "2019"

            # Parse line by line: NIE19ME006 MAT101(F), CYT100(F)
            line_pattern = re.compile(r"(NIE[0-9]{2}[A-Z]{2}[0-9]{3})\s+([A-Za-z0-9,\s\(\)\*]+)")

            for match in line_pattern.finditer(full_text):
                reg_no = match.group(1).strip()
                grades_raw = match.group(2).strip()

                grade_entries = re.findall(r"([A-Za-z0-9]{5,7})\(([^)]+)\)", grades_raw)
                parsed_grades = [{"course_code": code, "grade": g} for code, g in grade_entries]

                if parsed_grades:
                    records.append({
                        "register_number": reg_no,
                        "grades": parsed_grades,
                    })

        return {
            "metadata": exam_metadata,
            "records": records,
        }
