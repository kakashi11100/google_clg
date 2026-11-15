import re
import pdfplumber
from typing import Dict, Any, List

class CourseBookParser:
    @staticmethod
    def parse(file_path: str) -> Dict[str, Any]:
        allocations = []
        metadata = {}

        with pdfplumber.open(file_path) as pdf:
            full_text = "\n".join(page.extract_text() or "" for page in pdf.pages)

            branch_match = re.search(r"Branch\s+([A-Za-z\s]+)Semester", full_text)
            metadata["branch"] = branch_match.group(1).strip() if branch_match else "COMPUTER SCIENCE AND ENGINEERING"

            sem_match = re.search(r"Semester\s+S([1-8])", full_text)
            metadata["semester"] = int(sem_match.group(1)) if sem_match else 1

            ay_match = re.search(r"Academic Year\s+([0-9]{4}-[0-9]{4})", full_text)
            metadata["academic_year"] = ay_match.group(1).strip() if ay_match else "2022-2023"

            # Parse slots
            slot_blocks = re.split(r"Slot\s+[A-Z]", full_text)
            for block in slot_blocks:
                code_match = re.search(r"Course Code\s+([A-Za-z0-9]{5,7})", block)
                name_match = re.search(r"Course Name\s+([A-Za-z\s\-]+?)(Name of Faculty|Page No|$)", block)
                faculty_match = re.search(r"([A-Za-z\.\s]+)\((KTU-F[0-9]+)\)", block)
                phone_match = re.search(r"([0-9]{10})", block)
                email_match = re.search(r"([a-zA-Z0-9._-]+@[a-zA-Z0-9._-]+\.[a-zA-Z0-9._-]+)", block)

                if code_match and faculty_match:
                    allocations.append({
                        "course_code": code_match.group(1).strip(),
                        "course_name": name_match.group(1).strip() if name_match else code_match.group(1).strip(),
                        "faculty_name": faculty_match.group(1).strip(),
                        "ktu_faculty_id": faculty_match.group(2).strip(),
                        "contact_number": phone_match.group(1) if phone_match else "",
                        "email": email_match.group(1) if email_match else "",
                        "is_main_faculty": "Yes" in block,
                        "is_qp_setter": "QP Setter" in block,
                    })

        return {
            "metadata": metadata,
            "allocations": allocations,
        }
