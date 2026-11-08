export AWS_ACCESS_KEY_ID=test AWS_SECRET_ACCESS_KEY=test AWS_REGION=us-east-1
export TETHER_AWS_ENDPOINT=http://127.0.0.1:4566
export TETHER_AWS_VPC=vpc-default-us-east-1 TETHER_AWS_SUBNET=subnet-default-us-east-1-a
export TETHER_AWS_SOURCE=172.16.0.0/12
export TETHER_AWS_BASE_IMAGE=ami-tether-debian13 TETHER_AWS_BASE_USER=root
export TETHER_AWS_WARD=172.17.0.1 TETHER_AWS_ADDRESS=public
export TETHER_AWS_SSH_KEY="$HOME/.local/state/tether/aws/box-key"
export TETHER_STATE_BUCKET=tether-state
