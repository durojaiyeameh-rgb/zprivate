import { Global, Module } from '@nestjs/common';
import { ActivationGateService } from './activation-gate.service';

@Global()
@Module({ providers: [ActivationGateService], exports: [ActivationGateService] })
export class PolicyModule {}
