import logging
import os
from unittest.mock import patch

from backend.logging_config import setup_logging


class TestSetupLogging:
    def test_console_mode_default(self):
        setup_logging()
        root = logging.getLogger()
        assert len(root.handlers) > 0
        assert root.level == logging.INFO

    def test_json_mode(self):
        with patch.dict(os.environ, {"LOG_FORMAT": "json"}):
            setup_logging()
            root = logging.getLogger()
            assert len(root.handlers) > 0

    def test_silences_noisy_loggers(self):
        setup_logging()
        assert logging.getLogger("uvicorn.access").level == logging.WARNING
        assert logging.getLogger("httpx").level == logging.WARNING
