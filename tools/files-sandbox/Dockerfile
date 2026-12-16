# The local stand-in for the AgentCore Code Interpreter the assistants work with chat files in (files_run): Python 3.12
# with the libraries AgentCore preinstalls for documents, spreadsheets and pictures, curl, and the same working folder
# layout (files/, work/, output/ under an unprivileged user's home).
FROM python:3.12-slim

RUN apt-get update \
 && apt-get install -y --no-install-recommends curl poppler-utils procps \
 && rm -rf /var/lib/apt/lists/* \
 && pip install --no-cache-dir \
      pandas==2.3.3 polars==1.35.2 numpy openpyxl==3.1.5 xlrd==2.0.2 XlsxWriter pyxlsb \
      pypdf==6.4.0 PyPDF2 pdfplumber==0.11.8 pypdfium2==5.0.0 pdf2image pdfminer.six \
      python-docx docx2txt 'markitdown[pdf,docx,xlsx,xls,pptx]' python-pptx \
      pillow matplotlib \
 && useradd --create-home --uid 991 sandbox

USER sandbox
WORKDIR /home/sandbox
CMD ["sleep", "infinity"]
