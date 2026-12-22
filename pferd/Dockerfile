FROM python:3.12-slim
RUN pip install --no-cache-dir PFERD
COPY run.py /run.py
VOLUME ["/ilias", "/config", "/pferd-status"]
CMD ["python", "-u", "/run.py"]
