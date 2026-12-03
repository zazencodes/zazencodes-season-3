# Amazon Ergo in Pi

## Connect Pi to Amazon Bedrock

1. Install Pi and AWS CLI v2. In AWS IAM Identity Center, use a permission set that allows `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` for Ergo's global inference profile, the Ergo foundation model in `us-east-1`, and its global foundation model ARN. AWS documents the resource formats and organization policy requirements in its [global cross-Region inference guide](https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html).
2. Configure an AWS CLI profile named `ergo`. Use your organization's SSO start URL and SSO Region, select the account and role with Bedrock access, and enter `us-east-1` for the default client Region. Sign in and confirm the account and role.

   ```sh
   aws configure sso --profile ergo
   aws sso login --profile ergo
   aws sts get-caller-identity --profile ergo
   ```

3. Add the model definition from [pi/models.json](pi/models.json) to `~/.pi/agent/models.json`. If the file already exists, append the Ergo entry under `providers.amazon-bedrock.models`. Otherwise, copy the supplied file there.

4. Start Pi with the AWS profile you configured.

   ```sh
   AWS_PROFILE=ergo AWS_REGION=us-east-1 pi --model amazon-bedrock/global.amazon.ergo-1.0
   ```

## Results

I gave Amazon Ergo and GPT-6.2 Sol the same prompt in separate copies of my website.

> Add a sidebar to my articles for the ai engineer roadmap in the same style as this example: https://claude.dev/blog/solving-code-review-at-anthropic/

Here’s how each sidebar behaved as I scrolled through the same article.

### Amazon Ergo · High thinking

https://github.com/user-attachments/assets/7d3be009-10ad-439a-b599-d66b6158ff61

### GPT-6.2 Sol · Extra high thinking

https://github.com/user-attachments/assets/bc225dfe-9960-49df-9495-35c80acda47a
