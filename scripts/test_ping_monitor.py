"""Exercise cron-job.org settings and the manual shell step with a local curl stub."""
import json
from pathlib import Path
import subprocess
import unittest

import yaml


class Monitor(unittest.TestCase):
    def test_cron_job(self):
        path = Path(__file__).resolve().parents[1] / 'infra/cron-job/ping.json'
        job = json.loads(path.read_text())['job']
        self.assertIs(job['enabled'], True)
        self.assertEqual(job['url'], 'https://vandrouka-api.onrender.com/ping')
        self.assertEqual(job['requestMethod'], 0)  # GET
        self.assertIs(job['saveResponses'], False)
        self.assertIs(job['redirectSuccess'], False)
        schedule = job['schedule']
        self.assertEqual(schedule['timezone'], 'UTC')
        self.assertEqual(schedule['expiresAt'], 0)
        for key in ('hours', 'mdays', 'months', 'wdays'):
            self.assertEqual(schedule[key], [-1])
        self.assertEqual(schedule['minutes'], list(range(0, 60, 5)))

    def test_manual_monitor(self):
        path = Path(__file__).resolve().parents[1] / '.github/workflows/ping.yml'
        workflow = yaml.safe_load(path.read_text())
        self.assertEqual(set(workflow['on']), {'workflow_dispatch'})
        step, = workflow['jobs']['ping']['steps']
        stub = """
curl() {
  [[ "${!#}" == https://vandrouka-api.onrender.com/ping ]] || return 99
  printf '%s' "$CODE"
  return "$EXIT"
}
"""
        for code, error in [('204', 0), ('200', 0), ('302', 0), ('503', 0), ('204', 28)]:
            with self.subTest(code=code, error=error):
                check = subprocess.run(['bash', '-eo', 'pipefail', '-c', stub + step['run']],
                                       env={'CODE': code, 'EXIT': str(error)}, capture_output=True)
                self.assertEqual(check.returncode == 0, code == '204' and error == 0, check)


if __name__ == '__main__':
    unittest.main()
