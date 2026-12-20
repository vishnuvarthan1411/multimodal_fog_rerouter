import json, os
from datetime import datetime, timezone, timedelta
from decimal import Decimal
import boto3

IST = timezone(timedelta(hours=5, minutes=30))
table = boto3.resource("dynamodb").Table(os.environ["TABLE_NAME"])

def now_iso():
    return datetime.now(IST).isoformat(timespec="seconds")

def age_min(ts):
    if not ts:
        return None
    return max(0, int((datetime.now(IST) - datetime.fromisoformat(ts)).total_seconds() // 60))

def plain(obj):  # DynamoDB Decimals -> int/float
    return json.loads(json.dumps(obj, default=lambda d: int(d) if d % 1 == 0 else float(d)))

def alert_level(p):
    return "RED" if p > 0.40 else "AMBER" if p >= 0.15 else "GREEN"

def fog_class(m):
    if m is None:
        return "UNKNOWN"
    for limit, name in ((50, "VERY_DENSE"), (200, "DENSE"), (500, "MODERATE"), (1000, "SHALLOW")):
        if m < limit:
            return name
    return "NONE"

def get_trip(trip_id):
    item = table.get_item(Key={"pk": f"TRIP#{trip_id}", "sk": "STATE"}, ConsistentRead=True).get("Item")
    return plain(item) if item else None

def save_trip(trip):  # optimistic lock: poller and approval cannot overwrite each other
    old = trip.get("rev", 0)
    item = {**trip, "rev": old + 1, "pk": f"TRIP#{trip['trip_id']}", "sk": "STATE"}
    table.put_item(
        Item=json.loads(json.dumps(item), parse_float=Decimal),
        ConditionExpression="attribute_not_exists(pk) OR rev = :r",
        ExpressionAttributeValues={":r": old},
    )
    trip["rev"] = old + 1
