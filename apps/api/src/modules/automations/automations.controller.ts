import { Body, Controller, Get, Patch } from '@nestjs/common';
import type { AuthSession } from '@impact-flow/contracts';
import { AdminOnly, CurrentSession } from '../auth/auth.decorators';
import { AutomationPoliciesService } from './automation-policies.service';
import { UpdateAutomationConfigDto } from './dto/update-automation-config.dto';

@AdminOnly()
@Controller('automation-config')
export class AutomationsController {
  constructor(private readonly automation: AutomationPoliciesService) {}

  @Get()
  getConfig() {
    return this.automation.getConfig();
  }

  @Patch()
  updateConfig(
    @Body() input: UpdateAutomationConfigDto,
    @CurrentSession() session: AuthSession,
  ) {
    return this.automation.updateConfig(
      session.user.id,
      input,
    );
  }
}
