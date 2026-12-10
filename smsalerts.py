"""Send an SMS alert through Twilio. Credentials come from the environment, never from the code.

  TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_FROM, ALERT_TO

The old version sent a hard-coded "contamination" text as soon as the module was imported.
Decide *whether* to send with alerts.fault_aware_policy, which separates sensor faults from contamination.
"""
import os


def send_alert(message):
    from twilio.rest import Client

    client = Client(os.environ["TWILIO_ACCOUNT_SID"], os.environ["TWILIO_AUTH_TOKEN"])
    return client.messages.create(body=message, from_=os.environ["TWILIO_FROM"], to=os.environ["ALERT_TO"])


if __name__ == "__main__":
    import sys

    send_alert(" ".join(sys.argv[1:]) or "clearWattson test alert")
