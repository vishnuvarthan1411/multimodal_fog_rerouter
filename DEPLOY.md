# Deploying the Fog Guardian backend to AWS

Do not put keys in this repo. Get the model URL, model key and DemoKey privately from the backend owner.

## Needed
- AWS account and an IAM user with access keys
- AWS CLI and AWS SAM CLI
- Python 3.13 (or Docker Desktop and `sam build --use-container`)
- Region: ap-south-1 (same as the model)

## Steps (PowerShell, in the repo root, where template.yaml is)
1. `aws configure`, then `aws sts get-caller-identity` to check the login
2. `sam validate --lint`
3. `sam build`
4. `sam deploy --guided`
   - Stack name: fog-guardian
   - RiskEngineUrl: the model URL
   - RiskEngineKey: the model key
   - DemoKey: any secret word (the frontend sends it as the `x-demo-key` header)
   - AlertEmail: your email
   - Allow IAM role creation: Y
   - Save arguments to samconfig.toml: Y (samconfig.toml is in .gitignore; do not commit it)
5. Open the "Subscription Confirmation" email from AWS and click Confirm subscription
6. Copy `ApiUrl` from the deploy output and give it, with the DemoKey, to the frontend

## Test
- POST {ApiUrl}/v1/demo/scenario with {"scenario":"FOG"} and header x-demo-key
- GET {ApiUrl}/v1/trips/TRIP-LKO-DEL-BOM-001  -> `risk_status` should be "OK"
  ("UNAVAILABLE" means the model call failed: check CloudWatch logs for "risk engine failed")

## Remove everything
`sam delete --stack-name fog-guardian`

## Known issues
- Reloading the Fog scenario sends a new email each time
- Fog-Off (include_fog_features=false) returns a server error if the model is unreachable
