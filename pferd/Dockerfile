FROM python:3.12-slim
RUN pip install --no-cache-dir PFERD
COPY run.sh /run.sh
RUN chmod +x /run.sh
VOLUME ["/ilias", "/config"]
CMD ["/run.sh"]
