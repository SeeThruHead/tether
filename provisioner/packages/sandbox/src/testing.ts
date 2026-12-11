export { type FakeRule, type FakeSsh, type FakeVm, fakeConfig, fakePve } from "./pve/Pve.fixtures.ts"

export {
  type FakeBox,
  type FakeShell as FakeEc2Shell,
  fakeAwsConfig,
  fakeEc2,
  fakeEc2With
} from "./aws/Ec2.fixtures.ts"
