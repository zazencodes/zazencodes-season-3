# Amazon Ergo in Pi

The demo runs two Pi sessions against separate worktrees of the same Vue site. Amazon Ergo and OpenAI GPT-6.1 Sol each received the same request to add a sidebar to the AI Engineer Roadmap lessons.

## Connect Pi to Amazon Bedrock

1. Install Pi and AWS CLI v2. In AWS IAM Identity Center, use a permission set that allows `bedrock:InvokeModel` and `bedrock:InvokeModelWithResponseStream` for Ergo's global inference profile, the Ergo foundation model in `us-east-1`, and its global foundation model ARN. AWS documents the resource formats and organization policy requirements in its [global cross-Region inference guide](https://docs.aws.amazon.com/bedrock/latest/userguide/global-cross-region-inference.html).
2. Configure an AWS CLI profile named `ergo`. Use your organization's SSO start URL and SSO Region, select the account and role with Bedrock access, and enter `us-east-1` for the default client Region. Sign in and confirm the account and role.

   ```sh
   aws configure sso --profile ergo
   aws sso login --profile ergo
   aws sts get-caller-identity --profile ergo
   ```

3. Add the model definition from [pi/models.json](pi/models.json) to `~/.pi/agent/models.json`. If the file already exists, append the Ergo entry under `providers.amazon-bedrock.models`. Otherwise, copy the supplied file there.

## Run the comparison

From the first worktree, start Pi with the AWS profile you configured. The demo used the default AWS profile on the recording machine.

```sh
AWS_PROFILE=ergo AWS_REGION=us-east-1 pi --model amazon-bedrock/global.amazon.ergo-1.0
```

From the second worktree, start Pi with your OpenAI API key available.

```sh
pi --model openai/gpt-6.1-sol
```

The recording setup also included the Pi web-access extension for fetching the reference article. Install it with `pi install npm:pi-web-access` before starting Pi to make those tools available.

Both sessions received this prompt verbatim.

> Add a sidebar to my articles for the ai engineer roadmap in the same style as this example: https://claude.dev/blog/solving-code-review-at-anthropic/

## Demo previews

These links open the Course Welcome lesson while the corresponding local preview servers are running. Worktree paths are relative to the website checkout.

| Version | Preview | Worktree |
| --- | --- | --- |
| Ergo | [Open on port 5187](http://127.0.0.1:5187/courses/ai-engineer-roadmap/introduction/what-is-ai-engineering-/course-welcome) | `.worktrees/roadmap-sidebar-ergo` |
| OpenAI | [Open on port 5188](http://127.0.0.1:5188/courses/ai-engineer-roadmap/introduction/what-is-ai-engineering-/course-welcome) | `.worktrees/roadmap-sidebar-second-model` |

### Multi-Layer Networks

The recordings follow the same lesson from top to bottom so you can compare how each sidebar tracks the current section.

**Amazon Ergo**

https://github.com/user-attachments/assets/7d3be009-10ad-439a-b599-d66b6158ff61

**OpenAI GPT-6.1 Sol**

https://github.com/user-attachments/assets/bc225dfe-9960-49df-9495-35c80acda47a
